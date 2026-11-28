import assert from "node:assert/strict";
import test from "node:test";
import { pageTitle } from "./page-title.ts";

test("joins company, section, and item", () => {
  assert.equal(pageTitle("INTx", "Agents", "Desk"), "INTx - Agents - Desk");
  assert.equal(pageTitle("INTx", "Apps"), "INTx - Apps");
  assert.equal(pageTitle("INTx"), "INTx");
});

test("skips blank parts", () => {
  assert.equal(pageTitle("INTx", null, "Desk"), "INTx - Desk");
  assert.equal(pageTitle("  Acme  ", "  Tools  ", "  "), "Acme - Tools");
});
