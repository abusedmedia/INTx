import assert from "node:assert/strict";
import test from "node:test";
import { BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES } from "../../tools/bridge/key.ts";
import bridge, {
  bridgeIdentity,
  bridgeNeedsActivities,
  bridgeSurface,
  isBridgeDefaultName,
} from "../../tools/bridge/tool.ts";
import { isTemplatePlugin, normalizeInstanceSettings } from "../../tools/instance-settings.ts";
import { runBridgeTool } from "./bridge-run.ts";

test("INTx Bridge is an instantiable template with activity and source surfaces", () => {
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
    "App Source",
    "Send Email",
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

test("activity and App Source surfaces need Activities", () => {
  assert.equal(bridgeNeedsActivities("Agent Activity"), true);
  assert.equal(bridgeNeedsActivities("App Activity"), true);
  assert.equal(bridgeNeedsActivities("Tool Activity"), true);
  assert.equal(bridgeNeedsActivities("App Source"), true);
  assert.equal(bridgeNeedsActivities("Apps"), false);
  assert.equal(bridgeNeedsActivities("Tools"), false);
  assert.equal(bridgeNeedsActivities("Send Email"), false);
});

test("person surfaces need a signed-in person", async () => {
  const env = { DB: { prepare() { throw new Error("unused"); } } } as unknown as Env;
  for (const surface of ["Current User", "Agents", "Apps"] as const) {
    const result = JSON.parse(await runBridgeTool(env, { surface }, {}, { userId: "" }));
    assert.deepEqual(result, { error: "This bridge needs the signed-in person." });
  }
});

test("activity surfaces need a signed-in person before Activities", async () => {
  const env = { DB: { prepare() { throw new Error("unused"); } } } as unknown as Env;
  for (const surface of ["Agent Activity", "App Activity", "Tool Activity", "App Source"] as const) {
    const result = JSON.parse(await runBridgeTool(env, { surface }, {}, { userId: "" }));
    assert.deepEqual(result, { error: "This bridge needs the signed-in person." });
  }
});

test("activity surfaces refuse without Activities", async () => {
  const env = {
    ADMIN_EMAILS: "",
    DB: {
      prepare(sql: string) {
        if (sql.includes("FROM users")) {
          return {
            bind() {
              return {
                async first() {
                  return { email: "a@example.com" };
                },
              };
            },
          };
        }
        if (sql.includes("group_sections") || sql.includes("group_members")) {
          return {
            bind() {
              return {
                async all() {
                  return { results: [] };
                },
              };
            },
          };
        }
        throw new Error(`unexpected sql: ${sql}`);
      },
    },
  } as unknown as Env;
  for (const surface of ["Agent Activity", "App Source"] as const) {
    const result = JSON.parse(await runBridgeTool(env, { surface }, { appId: "app-1" }, { userId: "u1" }));
    assert.deepEqual(result, { error: "This bridge needs Activities." });
  }
});

test("Current User returns identity, groups, and sections", async () => {
  const env = {
    ADMIN_EMAILS: "a@example.com",
    DB: {
      prepare(sql: string) {
        if (sql.includes("FROM users")) {
          return {
            bind() {
              return {
                async first() {
                  return {
                    id: "u1",
                    email: "a@example.com",
                    name: "Ada",
                    created_at: "2026-01-01T00:00:00.000Z",
                    last_login_at: "2026-11-23T10:00:00.000Z",
                    last_access_at: "2026-11-23T12:00:00.000Z",
                  };
                },
              };
            },
          };
        }
        if (sql.includes("group_members") && sql.includes("groups g")) {
          return {
            bind() {
              return {
                async all() {
                  return { results: [{ id: "g1", name: "Builders" }] };
                },
              };
            },
          };
        }
        throw new Error(`unexpected sql: ${sql}`);
      },
    },
  } as unknown as Env;
  const result = JSON.parse(await runBridgeTool(env, { surface: "Current User" }, {}, { userId: "u1" }));
  assert.deepEqual(result, {
    id: "u1",
    email: "a@example.com",
    name: "Ada",
    admin: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastLoginAt: "2026-11-23T10:00:00.000Z",
    lastAccessAt: "2026-11-23T12:00:00.000Z",
    groups: [{ id: "g1", name: "Builders" }],
    sections: ["agents", "apps", "tools", "activities", "settings"],
    editing: ["agents", "apps", "tools", "activities", "settings"],
  });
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

test("App Source requires an app id", () => {
  const params = bridge.parametersFor({ surface: "App Source" });
  assert.equal(typeof params.properties.appId, "object");
  assert.deepEqual(params.required, ["appId"]);
});

test("each bridge surface has a default name and description", () => {
  for (const surface of BRIDGE_SURFACES) {
    const identity = bridgeIdentity(surface);
    assert.equal(identity.name, surface);
    assert.ok(identity.description.length > 20);
    assert.equal(isBridgeDefaultName(identity.name), true);
  }
  assert.equal(isBridgeDefaultName("INTx Bridge"), true);
  assert.equal(isBridgeDefaultName("Custom bridge"), false);
});
