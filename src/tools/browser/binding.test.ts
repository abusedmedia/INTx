import assert from "node:assert/strict";
import test from "node:test";
import { browserBinding, browserRunEnabled } from "./binding.ts";

test("browser run stays off without a BROWSER binding", () => {
  assert.equal(browserBinding({}), undefined);
  assert.equal(browserRunEnabled({}), false);
});

test("browser run is on when BROWSER.quickAction is present", () => {
  const env = { BROWSER: { quickAction() {} } };
  assert.equal(browserRunEnabled(env), true);
  assert.equal(browserBinding(env), env.BROWSER);
});
