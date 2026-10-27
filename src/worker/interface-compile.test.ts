import assert from "node:assert/strict";
import test from "node:test";
import { compileInterfaceSource } from "./interface-compile.ts";

const component = [
  'import { useState } from "react";',
  'import { Button } from "@mantine/core";',
  "export default function Interface() {",
  "  const [count, setCount] = useState<number>(0);",
  "  return <Button onClick={() => setCount(count + 1)}>{count}</Button>;",
  "}",
].join("\n");

test("compiles a React component and rewrites the allowed imports", () => {
  const result = compileInterfaceSource(component);
  assert.ok("compiled" in result);
  if (!("compiled" in result)) return;
  assert.match(result.compiled, /const \{ useState \} = React;/);
  assert.match(result.compiled, /const \{ Button \} = Mantine;/);
  assert.match(result.compiled, /React\.createElement/);
  assert.match(result.compiled, /globalThis\.__INTX_MOUNT__\(\)/);
  assert.doesNotMatch(result.compiled, /\bimport\b/);
});

test("rejects an import outside react and Mantine", () => {
  const result = compileInterfaceSource(
    ['import fs from "node:fs";', "export default function Interface() { return null; }"].join("\n"),
  );
  assert.deepEqual(result, { error: "Import node:fs is not available." });
});

test("rejects a dynamic import", () => {
  const result = compileInterfaceSource(
    [
      "export default function Interface() {",
      '  return import("@mantine/core");',
      "}",
    ].join("\n"),
  );
  assert.deepEqual(result, { error: "Dynamic import is not available." });
});

test("requires the Interface function", () => {
  assert.deepEqual(compileInterfaceSource("export default function Page() { return null; }"), {
    error: "Export a default function named Interface.",
  });
});

test("compiles a date picker from either Mantine package", () => {
  const body = ["export default function Interface() {", "  return <DatePicker />;", "}"].join("\n");
  for (const spec of ["@mantine/core", "@mantine/dates"]) {
    const result = compileInterfaceSource([`import { DatePicker } from "${spec}";`, body].join("\n"));
    assert.ok("compiled" in result, spec);
    if (!("compiled" in result)) return;
    assert.match(result.compiled, /const \{ DatePicker \} = Mantine;/);
  }
});

test("rejects a component the frame cannot render", () => {
  const result = compileInterfaceSource(
    [
      "import { MissingWidget } from '@mantine/core';",
      "export default function Interface() {",
      "  return <MissingWidget />;",
      "}",
    ].join("\n"),
  );
  assert.deepEqual(result, { error: "MissingWidget is not available from @mantine/core." });
});

test("rejects compiled frame code so a later revision still has the source", () => {
  const result = compileInterfaceSource(
    "globalThis.__INTX_MOUNT__(); export default function Interface() { return null; }",
  );
  assert.deepEqual(result, { error: "Return the component source. Compiled code cannot be revised." });
  const input = compileInterfaceSource(
    "globalThis.__INTX_INPUT__ = {}; export default function Interface() { return null; }",
  );
  assert.deepEqual(input, { error: "Return the component source. Compiled code cannot be revised." });
});
