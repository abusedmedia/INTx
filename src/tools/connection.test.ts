import assert from "node:assert/strict";
import test from "node:test";
import {
  accountMode,
  connectionRequired,
  connectionReturnPath,
  grantSubject,
  oauthInstanceKey,
  pickerRequired,
  readConnectionRequired,
  readPickerRequired,
  sharedConnectFromAppOrAgent,
  SHARED_SUBJECT,
} from "./connection.ts";

test("account mode defaults and grant subjects", () => {
  assert.equal(accountMode(undefined, "shared"), "shared");
  assert.equal(accountMode(undefined, "personal"), "personal");
  assert.equal(accountMode({ account: "personal" }, "shared"), "personal");
  assert.equal(grantSubject("shared", "user-1"), SHARED_SUBJECT);
  assert.equal(grantSubject("personal", "user-1"), "user-1");
});

test("a connection result names the tool and mode", () => {
  const text = connectionRequired("t0123456789abcdef0123", "Gmail", "personal");
  assert.deepEqual(readConnectionRequired(text), {
    connection: "required",
    toolKey: "t0123456789abcdef0123",
    name: "Gmail",
    mode: "personal",
  });
  assert.equal(readConnectionRequired('{"error":"nope"}'), null);
  assert.equal(readConnectionRequired("not json"), null);
  const picked = pickerRequired("t0123456789abcdef0123", "Google Sheets", "personal", "sheets");
  assert.deepEqual(readPickerRequired(picked), {
    picker: "required",
    toolKey: "t0123456789abcdef0123",
    name: "Google Sheets",
    mode: "personal",
    view: "sheets",
  });
  assert.equal(readPickerRequired(text), null);
});

test("return paths stay on the app, the agent, or the tool", () => {
  const tool = "t0123456789abcdef0123";
  const app = "11111111-1111-1111-1111-111111111111";
  const agent = "22222222-2222-2222-2222-222222222222";
  assert.equal(connectionReturnPath(`/apps?i=${app}`, { appId: app }), `/apps?i=${app}`);
  assert.equal(connectionReturnPath(`/agents?a=${agent}`, { agentId: agent }), `/agents?a=${agent}`);
  assert.equal(connectionReturnPath(`/tools?t=${tool}`, { toolKey: tool }), `/tools?t=${tool}`);
  assert.equal(connectionReturnPath(`/apps?i=${app}`, { agentId: agent }), null);
  assert.equal(connectionReturnPath("https://evil.example/apps", { appId: app }), null);
  assert.equal(connectionReturnPath("//evil.example", { appId: app }), null);
  assert.equal(oauthInstanceKey(`${tool}_search`), tool);
  assert.equal(oauthInstanceKey(tool), tool);
});

test("shared connect from an app or agent return path is recognized", () => {
  const app = "11111111-1111-1111-1111-111111111111";
  const agent = "22222222-2222-2222-2222-222222222222";
  assert.equal(sharedConnectFromAppOrAgent(`/apps?i=${app}`), true);
  assert.equal(sharedConnectFromAppOrAgent(`/agents?a=${agent}`), true);
  assert.equal(sharedConnectFromAppOrAgent("/tools?t=t0123456789abcdef0123"), false);
  assert.equal(sharedConnectFromAppOrAgent("//evil.example/apps"), false);
});
