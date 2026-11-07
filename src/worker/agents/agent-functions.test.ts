import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AGENTS_KEY } from "../../tools/agents/tool.ts";
import { mayCallAgents, offeredAgents } from "./agent-functions.ts";

describe("mayCallAgents", () => {
  it("is false when INTx Agents is not among the tools", () => {
    assert.equal(mayCallAgents([]), false);
    assert.equal(mayCallAgents([{ key: "intx_store" }, { key: "lookup_notes" }]), false);
  });

  it("is true when INTx Agents is among the tools", () => {
    assert.equal(mayCallAgents([{ key: AGENTS_KEY }]), true);
    assert.equal(mayCallAgents([{ key: "lookup_notes" }, { key: AGENTS_KEY }]), true);
  });

  it("offers an app's agents only when INTx Agents is checked", () => {
    const agents = [{ id: "notes" }];
    assert.deepEqual(offeredAgents([], agents), []);
    assert.deepEqual(offeredAgents([{ key: "intx_store" }], agents), []);
    assert.deepEqual(offeredAgents([{ key: AGENTS_KEY }], agents), agents);
  });
});
