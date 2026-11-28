import assert from "node:assert/strict";
import test from "node:test";
import { agentObjectName, parseAgentObjectName } from "./agent-name.ts";
import { interactionUserId, runMatchesStore, storeUserForRun } from "./agent-sharing.ts";

test("shared keeps one store for every person", () => {
  assert.equal(interactionUserId("shared", "owner", "member"), "owner");
  assert.equal(storeUserForRun("shared", "owner", "chat", "member"), "owner");
  assert.equal(agentObjectName("owner", "agent", interactionUserId("shared", "owner", "member")), "owner:agent");
});

test("personal gives each person a store and keeps the owner name", () => {
  assert.equal(interactionUserId("personal", "owner", "member"), "member");
  assert.equal(interactionUserId("personal", "owner", "owner"), "owner");
  assert.equal(interactionUserId("personal", "owner", " "), "owner");
  assert.equal(agentObjectName("owner", "agent", "owner"), "owner:agent");
  assert.equal(agentObjectName("owner", "agent", "member"), "owner:agent:member");
  assert.deepEqual(parseAgentObjectName("owner:agent:member"), {
    ownerId: "owner",
    agentId: "agent",
    userId: "member",
  });
  assert.deepEqual(parseAgentObjectName("owner:agent"), {
    ownerId: "owner",
    agentId: "agent",
    userId: "owner",
  });
});

test("a schedule and an API call stay on the owner", () => {
  assert.equal(storeUserForRun("personal", "owner", "schedule", "member"), "owner");
  assert.equal(storeUserForRun("personal", "owner", "api", ""), "owner");
  assert.equal(storeUserForRun("personal", "owner", "chat", "member"), "member");
  assert.equal(storeUserForRun("personal", "owner", "app", "member"), "member");
  assert.equal(
    runMatchesStore("personal", "owner", "member", { trigger: "chat", launcherUserId: "member" }),
    true,
  );
  assert.equal(
    runMatchesStore("personal", "owner", "member", { trigger: "chat", launcherUserId: "owner" }),
    false,
  );
});
