import assert from "node:assert/strict";
import test from "node:test";
import { BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES } from "../../tools/bridge/key.ts";
import bridge, { bridgeSurface } from "../../tools/bridge/tool.ts";
import { isTemplatePlugin, normalizeInstanceSettings } from "../../tools/instance-settings.ts";
import { runBridgeTool } from "./bridge-run.ts";

test("INTx Bridge is an instantiable template with activity surfaces", () => {
  assert.equal(bridge.key, BRIDGE_PLUGIN_KEY);
  assert.equal(bridge.private, undefined);
  assert.equal(isTemplatePlugin(bridge), true);
  assert.deepEqual(BRIDGE_SURFACES, [
    "Current User",
    "Agents",
    "Apps",
    "Tools",
    "Agent Activity",
    "App Activity",
    "Tool Activity",
  ]);
  const accepted = normalizeInstanceSettings(bridge, { surface: "Current User" }, "enable");
  assert.equal("error" in accepted, false);
  const rejected = normalizeInstanceSettings(bridge, { surface: "Secrets" }, "save");
  assert.deepEqual(rejected, { error: "Choose a surface." });
});

test("bridgeSurface reads the saved choice", () => {
  assert.equal(bridgeSurface({ surface: "Agents" }), "Agents");
  assert.equal(bridgeSurface({}), "");
});

test("person surfaces need a signed-in person", async () => {
  const env = { DB: { prepare() { throw new Error("unused"); } } } as unknown as Env;
  for (const surface of ["Current User", "Agents", "Apps", "Agent Activity", "App Activity"] as const) {
    const result = JSON.parse(await runBridgeTool(env, { surface }, {}, { userId: "" }));
    assert.deepEqual(result, { error: "This bridge needs the signed-in person." });
  }
});

test("Current User returns id, email, and name", async () => {
  const env = {
    DB: {
      prepare(sql: string) {
        assert.match(sql, /FROM users/);
        return {
          bind() {
            return {
              async first() {
                return { id: "u1", email: "a@example.com", name: "Ada" };
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
  const result = JSON.parse(await runBridgeTool(env, { surface: "Current User" }, {}, { userId: "u1" }));
  assert.deepEqual(result, { id: "u1", email: "a@example.com", name: "Ada" });
});

test("activity surfaces name optional filters", () => {
  const app = bridge.parametersFor({ surface: "App Activity" });
  assert.equal(typeof app.properties.appId, "object");
  assert.equal(typeof app.properties.limit, "object");
  assert.equal(typeof app.properties.since, "object");
  const agent = bridge.parametersFor({ surface: "Agent Activity" });
  assert.equal(typeof agent.properties.agentId, "object");
  const tool = bridge.parametersFor({ surface: "Tool Activity" });
  assert.equal(typeof tool.properties.toolKey, "object");
  assert.equal(bridge.parametersFor({ surface: "Tools" }).properties.toolKey, undefined);
});
