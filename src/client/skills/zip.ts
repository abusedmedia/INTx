import { isIgnoredSkillPath, isSkillTextPath, normalizeSkillPath } from "../../worker/skills/skills.ts";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;
const ZIP64 = 0xffffffff;
const MAX_ZIP_BYTES = 8_000_000;
const MAX_ENTRIES = 100;
const MAX_ENTRY_BYTES = 1_000_000;

export type ZipFile = { path: string; bytes: Uint8Array };

export async function readZip(bytes: Uint8Array): Promise<ZipFile[] | { error: string }> {
  if (bytes.length < 22 || bytes.length > MAX_ZIP_BYTES) {
    return { error: bytes.length > MAX_ZIP_BYTES ? "Keep the zip under 8 MB." : "This zip could not be read." };
  }
  const directory = findCentralDirectory(bytes);
  if (!directory) return { error: "This zip could not be read." };
  if ("error" in directory) return directory;
  const entries = readCentralDirectory(bytes, directory.offset, directory.count);
  if ("error" in entries) return entries;
  const files: ZipFile[] = [];
  for (const entry of entries) {
    if (entry.encrypted) return { error: "This zip is encrypted." };
    const path = normalizeSkillPath(entry.name);
    if (!path || path.endsWith("/") || isIgnoredSkillPath(path)) continue;
    if (!isSkillTextPath(path)) {
      files.push({ path, bytes: new Uint8Array() });
      continue;
    }
    if (entry.method !== 0 && entry.method !== 8) {
      return { error: "This zip uses a compression this import cannot read." };
    }
    if (entry.compressedSize > MAX_ENTRY_BYTES) return { error: "A file in this zip is too large." };
    const data = await readEntry(bytes, entry);
    if ("error" in data) return data;
    if (data.bytes.length > MAX_ENTRY_BYTES) return { error: "A file in this zip is too large." };
    files.push({ path, bytes: data.bytes });
  }
  return files;
}

type CentralDirectory = { count: number; offset: number };

function findCentralDirectory(bytes: Uint8Array): CentralDirectory | { error: string } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, bytes.length - 22 - 65_535);
  for (let index = bytes.length - 22; index >= start; index -= 1) {
    if (view.getUint32(index, true) !== EOCD) continue;
    const commentLength = view.getUint16(index + 20, true);
    if (index + 22 + commentLength !== bytes.length) continue;
    if (view.getUint16(index + 4, true) !== 0 || view.getUint16(index + 6, true) !== 0) {
      return { error: "This zip could not be read." };
    }
    const count = view.getUint16(index + 10, true);
    const size = view.getUint32(index + 12, true);
    const offset = view.getUint32(index + 16, true);
    if (count > MAX_ENTRIES) return { error: "This zip has too many files." };
    if (size === ZIP64 || offset === ZIP64) return { error: "This zip could not be read." };
    if (offset + size > bytes.length) return { error: "This zip could not be read." };
    return { count, offset };
  }
  return null;
}

type CentralEntry = {
  method: number;
  compressedSize: number;
  name: string;
  localOffset: number;
  encrypted: boolean;
};

function readCentralDirectory(bytes: Uint8Array, offset: number, count: number): CentralEntry[] | { error: string } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries: CentralEntry[] = [];
  let cursor = offset;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== CENTRAL) {
      return { error: "This zip could not be read." };
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > bytes.length || compressedSize === ZIP64 || localOffset === ZIP64) {
      return { error: "This zip could not be read." };
    }
    entries.push({
      method,
      compressedSize,
      name: new TextDecoder().decode(bytes.subarray(nameStart, nameEnd)),
      localOffset,
      encrypted: (flags & 1) === 1,
    });
    cursor = nameEnd + extraLength + commentLength;
  }
  return entries;
}

async function readEntry(
  bytes: Uint8Array,
  entry: CentralEntry,
): Promise<{ bytes: Uint8Array } | { error: string }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localOffset;
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== LOCAL) {
    return { error: "This zip could not be read." };
  }
  const nameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const start = offset + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > bytes.length) return { error: "This zip could not be read." };
  const compressed = bytes.subarray(start, end);
  if (entry.method === 0) return { bytes: compressed.slice() };
  try {
    const buffer = new ArrayBuffer(compressed.byteLength);
    new Uint8Array(buffer).set(compressed);
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return { bytes: new Uint8Array(await new Response(stream).arrayBuffer()) };
  } catch {
    return { error: "This zip could not be read." };
  }
}
