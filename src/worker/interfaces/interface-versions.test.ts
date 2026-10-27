import assert from "node:assert/strict";
import test from "node:test";
import type { InterfaceMessage, InterfaceVersionRow } from "./interfaces-db.ts";
import {
  messagesThroughVersion,
  planVersionTurn,
  PREVIOUS_PAGE_LABEL,
  toVersionSummaries,
  versionLabel,
} from "./interface-versions.ts";

function message(id: string, role: "user" | "assistant", content: string): InterfaceMessage {
  return { id, role, content, createdAt: id };
}

function version(
  id: string,
  seq: number,
  userMessageId: string | null,
  source = `source-${seq}`,
): InterfaceVersionRow {
  return {
    id,
    interfaceId: "iface",
    seq,
    source,
    inputSchema: "",
    userMessageId,
    assistantMessageId: userMessageId ? `a-${userMessageId}` : null,
    createdAt: `t-${seq}`,
  };
}

test("messages through the open version stop before the next version's user message", () => {
  const messages = [
    message("u1", "user", "first"),
    message("a1", "assistant", "ok"),
    message("u2", "user", "second"),
    message("a2", "assistant", "ok"),
    message("u3", "user", "third"),
    message("a3", "assistant", "ok"),
  ];
  const versions = [version("v1", 1, "u1"), version("v2", 2, "u2"), version("v3", 3, "u3")];
  assert.deepEqual(
    messagesThroughVersion(messages, versions, "v1").map((row) => row.id),
    ["u1", "a1"],
  );
  assert.deepEqual(
    messagesThroughVersion(messages, versions, "v2").map((row) => row.id),
    ["u1", "a1", "u2", "a2"],
  );
  assert.deepEqual(
    messagesThroughVersion(messages, versions, "v3").map((row) => row.id),
    ["u1", "a1", "u2", "a2", "u3", "a3"],
  );
});

test("a new message from an older head drops later versions", () => {
  const versions = [version("v1", 1, "u1"), version("v2", 2, "u2"), version("v3", 3, "u3")];
  const plan = planVersionTurn(versions, "v1", "source-1", true);
  assert.equal(plan.dropFromMessageId, "u2");
  assert.deepEqual(plan.dropVersionIds, ["v2", "v3"]);
  assert.equal(plan.snapshotPriorSource, false);
  assert.equal(plan.commitSource, true);
  assert.equal(plan.nextSeq, 2);
});

test("an unchanged reply does not add a version", () => {
  const versions = [version("v1", 1, "u1")];
  const plan = planVersionTurn(versions, "v1", "source-1", false);
  assert.equal(plan.commitSource, false);
  assert.equal(plan.snapshotPriorSource, false);
  assert.deepEqual(plan.dropVersionIds, []);
  assert.equal(plan.nextSeq, 1);
});

test("the first change to a page with source snapshots it as previous", () => {
  const plan = planVersionTurn([], null, "existing source", true);
  assert.equal(plan.snapshotPriorSource, true);
  assert.equal(plan.commitSource, true);
  assert.equal(plan.nextSeq, 2);
  assert.equal(versionLabel(null), PREVIOUS_PAGE_LABEL);
});

test("version summaries mark the head and label from the user message", () => {
  const messages = [message("u1", "user", "Make a form"), message("a1", "assistant", "Done")];
  const versions = [version("v1", 1, "u1"), version("v0", 0, null)];
  const summaries = toVersionSummaries(versions, messages, "v1");
  assert.equal(summaries[0]?.label, PREVIOUS_PAGE_LABEL);
  assert.equal(summaries[0]?.current, false);
  assert.equal(summaries[1]?.label, "Make a form");
  assert.equal(summaries[1]?.current, true);
});
