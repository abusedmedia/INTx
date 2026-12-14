type FileNode = { kind: "file"; data: Uint8Array; ino: number };
type DirNode = { kind: "dir"; children: Map<string, FsNode>; ino: number };
type FsNode = FileNode | DirNode;

type StatResult = {
  dev: number;
  ino: number;
  mode: number;
  uid: number;
  gid: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  mtime: Date;
  ctime: Date;
  isFile: () => boolean;
  isDirectory: () => boolean;
  isSymbolicLink: () => boolean;
};

function fsError(code: string, message: string): Error {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  return error;
}

function partsOf(path: string): string[] {
  const cleaned = path.replaceAll("\\", "/").replace(/\/+/g, "/");
  const raw = cleaned.split("/").filter((part) => part.length > 0 && part !== ".");
  const parts: string[] = [];
  for (const part of raw) {
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts;
}

function asBytes(data: unknown): Uint8Array {
  if (typeof data === "string") return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw fsError("ERR_INVALID_ARG_TYPE", "File data must be text or bytes.");
}

function wantsText(options: unknown): boolean {
  if (options === "utf8" || options === "utf-8") return true;
  if (!options || typeof options !== "object" || !("encoding" in options)) return false;
  const encoding = (options as { encoding?: unknown }).encoding;
  return encoding === "utf8" || encoding === "utf-8";
}

function statOf(node: FsNode): StatResult {
  const now = Date.now();
  const file = node.kind === "file";
  return {
    dev: 1,
    ino: node.ino,
    mode: file ? 0o100644 : 0o040755,
    uid: 0,
    gid: 0,
    size: file ? node.data.byteLength : 0,
    mtimeMs: now,
    ctimeMs: now,
    mtime: new Date(now),
    ctime: new Date(now),
    isFile: () => file,
    isDirectory: () => !file,
    isSymbolicLink: () => false,
  };
}

/**
 * In-memory filesystem for isomorphic-git. Workers have no disk.
 * `promises` stays enumerable so isomorphic-git binds the promise API.
 */
export class MemoryFS {
  #root: DirNode = { kind: "dir", children: new Map(), ino: 1 };
  #nextIno = 2;
  promises: {
    readFile: (path: string, options?: unknown) => Promise<string | Uint8Array>;
    writeFile: (path: string, data: unknown) => Promise<void>;
    unlink: (path: string) => Promise<void>;
    readdir: (path: string) => Promise<string[]>;
    mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
    rmdir: (path: string) => Promise<void>;
    stat: (path: string) => Promise<StatResult>;
    lstat: (path: string) => Promise<StatResult>;
    readlink: (path: string) => Promise<string>;
    symlink: (target: string, path: string) => Promise<void>;
    chmod: (path: string, mode: number) => Promise<void>;
  };

  constructor() {
    const fs = this;
    this.promises = {
      readFile: (path, options) => fs.#readFile(path, options),
      writeFile: (path, data) => fs.#writeFile(path, data),
      unlink: (path) => fs.#unlink(path),
      readdir: (path) => fs.#readdir(path),
      mkdir: (path, options) => fs.#mkdir(path, options),
      rmdir: (path) => fs.#rmdir(path),
      stat: (path) => fs.#stat(path),
      lstat: (path) => fs.#stat(path),
      readlink: async () => {
        throw fsError("ENOTSUP", "Links are not supported.");
      },
      symlink: async () => {
        throw fsError("ENOTSUP", "Links are not supported.");
      },
      chmod: async () => undefined,
    };
  }

  #node(path: string): FsNode | undefined {
    let current: FsNode = this.#root;
    for (const part of partsOf(path)) {
      if (current.kind !== "dir") return undefined;
      const next = current.children.get(part);
      if (!next) return undefined;
      current = next;
    }
    return current;
  }

  #parent(path: string): { dir: DirNode; name: string } | undefined {
    const parts = partsOf(path);
    const name = parts.pop();
    if (!name) return undefined;
    let current: FsNode = this.#root;
    for (const part of parts) {
      if (current.kind !== "dir") return undefined;
      const next = current.children.get(part);
      if (!next) return undefined;
      current = next;
    }
    if (current.kind !== "dir") return undefined;
    return { dir: current, name };
  }

  async #readFile(path: string, options?: unknown): Promise<string | Uint8Array> {
    const node = this.#node(path);
    if (!node) throw fsError("ENOENT", `ENOENT: ${path}`);
    if (node.kind !== "file") throw fsError("EISDIR", `EISDIR: ${path}`);
    if (wantsText(options)) return new TextDecoder().decode(node.data);
    return node.data;
  }

  async #writeFile(path: string, data: unknown): Promise<void> {
    const parent = this.#parent(path);
    if (!parent) throw fsError("ENOENT", `ENOENT: ${path}`);
    const existing = parent.dir.children.get(parent.name);
    if (existing?.kind === "dir") throw fsError("EISDIR", `EISDIR: ${path}`);
    parent.dir.children.set(parent.name, {
      kind: "file",
      data: asBytes(data),
      ino: existing?.ino ?? this.#nextIno++,
    });
  }

  async #unlink(path: string): Promise<void> {
    const parent = this.#parent(path);
    const existing = parent?.dir.children.get(parent.name);
    if (!parent || !existing) throw fsError("ENOENT", `ENOENT: ${path}`);
    if (existing.kind !== "file") throw fsError("EISDIR", `EISDIR: ${path}`);
    parent.dir.children.delete(parent.name);
  }

  async #readdir(path: string): Promise<string[]> {
    const node = this.#node(path);
    if (!node) throw fsError("ENOENT", `ENOENT: ${path}`);
    if (node.kind !== "dir") throw fsError("ENOTDIR", `ENOTDIR: ${path}`);
    return [...node.children.keys()].sort();
  }

  async #mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    const parts = partsOf(path);
    if (parts.length === 0) return;
    let current = this.#root;
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index] ?? "";
      const next = current.children.get(part);
      const last = index === parts.length - 1;
      if (!next) {
        if (!last && !options?.recursive) throw fsError("ENOENT", `ENOENT: ${path}`);
        const dir: DirNode = { kind: "dir", children: new Map(), ino: this.#nextIno++ };
        current.children.set(part, dir);
        current = dir;
        continue;
      }
      if (next.kind !== "dir") throw fsError("ENOTDIR", `ENOTDIR: ${path}`);
      if (last && !options?.recursive) throw fsError("EEXIST", `EEXIST: ${path}`);
      current = next;
    }
  }

  async #rmdir(path: string): Promise<void> {
    const parent = this.#parent(path);
    const existing = parent?.dir.children.get(parent.name);
    if (!parent || !existing) throw fsError("ENOENT", `ENOENT: ${path}`);
    if (existing.kind !== "dir") throw fsError("ENOTDIR", `ENOTDIR: ${path}`);
    if (existing.children.size > 0) throw fsError("ENOTEMPTY", `ENOTEMPTY: ${path}`);
    parent.dir.children.delete(parent.name);
  }

  async #stat(path: string): Promise<StatResult> {
    const node = this.#node(path);
    if (!node) throw fsError("ENOENT", `ENOENT: ${path}`);
    return statOf(node);
  }
}
