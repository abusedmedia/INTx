import assert from "node:assert/strict";
import test from "node:test";
import { jsxSpans, sourceForChain, stampJsxSource } from "./jsx-span.ts";

const source = [
  'import { useState } from "react";',
  "export default function Interface() {",
  "  const [count, setCount] = useState<number>(0);",
  "  const note = `not a <Button>`;",
  "  // <Skip></Skip>",
  "  return (",
  "    <Stack>",
  "      <Button onClick={() => count > 0} label=\"a > b\">Save</Button>",
  "      <Group>",
  "        <Button>Cancel</Button>",
  "      </Group>",
  "      <Icon />",
  "    </Stack>",
  "  );",
  "}",
].join("\n");

test("reads JSX elements and leaves types, strings, and comments alone", () => {
  const names = jsxSpans(source).map((span) => span.name);
  assert.deepEqual(names, ["Stack", "Button", "Group", "Button", "Icon"]);
});

test("returns the nested element a click names", () => {
  const cancel = sourceForChain(source, ["Button", "Group", "Stack"]);
  assert.equal(cancel, "<Button>Cancel</Button>");
  const save = sourceForChain(source, ["Button", "Stack"], "Save");
  assert.match(save, /^<Button onClick=\{\(\) => count > 0\} label="a > b">Save<\/Button>$/);
  const icon = sourceForChain(source, ["Icon"]);
  assert.equal(icon, "<Icon />");
});

test("stamps a copy and leaves the saved source unchanged", () => {
  const stamped = stampJsxSource(source);
  assert.equal(source.includes("data-intx-src"), false);
  const start = source.indexOf("<Icon />");
  assert.match(stamped, new RegExp(`<Icon data-intx-src="${start}:${start + "<Icon />".length}" />`));
});
