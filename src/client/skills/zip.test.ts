import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { readZip } from "./zip.ts";

test("reads a stored file and a deflated file from a zip", async () => {
  const zip = makeZip([
    { name: "Release Notes/SKILL.md", data: text("# Notes") },
    { name: "Release Notes/knowledge/handbook.md", data: text("The handbook."), method: 8 },
  ]);
  const files = await readZip(zip);
  assert.ok(!("error" in files));
  if ("error" in files) return;
  const byPath = new Map(files.map((file) => [file.path, new TextDecoder().decode(file.bytes)]));
  assert.equal(byPath.get("Release Notes/SKILL.md"), "# Notes");
  assert.equal(byPath.get("Release Notes/knowledge/handbook.md"), "The handbook.");
});

function text(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function makeZip(files: { name: string; data: Uint8Array; method?: 0 | 8 }[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const method = file.method ?? 0;
    const name = text(file.name);
    const data = method === 8 ? deflateRawSync(file.data) : file.data;
    const local = concat([
      le(0x04034b50, 4),
      le(20, 2),
      le(0, 2),
      le(method, 2),
      le(0, 2),
      le(0, 2),
      le(0, 4),
      le(data.length, 4),
      le(file.data.length, 4),
      le(name.length, 2),
      le(0, 2),
      name,
      data,
    ]);
    locals.push(local);
    centrals.push(
      concat([
        le(0x02014b50, 4),
        le(20, 2),
        le(20, 2),
        le(0, 2),
        le(method, 2),
        le(0, 2),
        le(0, 2),
        le(0, 4),
        le(data.length, 4),
        le(file.data.length, 4),
        le(name.length, 2),
        le(0, 2),
        le(0, 2),
        le(0, 2),
        le(0, 2),
        le(0, 4),
        le(offset, 4),
        name,
      ]),
    );
    offset += local.length;
  }
  const central = concat(centrals);
  const eocd = concat([
    le(0x06054b50, 4),
    le(0, 2),
    le(0, 2),
    le(files.length, 2),
    le(files.length, 2),
    le(central.length, 4),
    le(offset, 4),
    le(0, 2),
  ]);
  return concat([...locals, central, eocd]);
}

function le(value: number, width: 2 | 4): Uint8Array {
  const bytes = new Uint8Array(width);
  const view = new DataView(bytes.buffer);
  if (width === 2) view.setUint16(0, value, true);
  else view.setUint32(0, value, true);
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
