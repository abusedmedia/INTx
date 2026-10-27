import assert from "node:assert/strict";
import test from "node:test";
import { compileInterfaceSource } from "../worker/interfaces/interface-compile.ts";
import { readCodeApp } from "./read.ts";
import welcome from "./welcome/app.ts";

test("reads the welcome app and compiles its page", () => {
  const app = readCodeApp(welcome);
  assert.ok(app);
  assert.equal(app?.id, "welcome");
  const compiled = compileInterfaceSource(app?.source ?? "");
  assert.ok("compiled" in compiled);
});

test("rejects a code app whose id is not a key", () => {
  assert.equal(readCodeApp({ ...welcome, id: "Welcome" }), null);
  assert.equal(readCodeApp({ ...welcome, id: "11111111-1111-4111-8111-111111111111" }), null);
});
