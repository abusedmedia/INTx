import assert from "node:assert/strict";
import test from "node:test";
import {
  isToolRunRequest,
  readApiBody,
  readMcpCall,
  readToolCaller,
  toolApiResponse,
  toolTriggerError,
  type ToolTriggerInput,
} from "./tool-triggers.ts";

function input(patch: Partial<ToolTriggerInput> = {}): ToolTriggerInput {
  return {
    scheduleEnabled: false,
    scheduleCron: "",
    scheduleInput: "",
    apiEnabled: false,
    webhookEnabled: false,
    webhookUrl: "",
    mcpEnabled: false,
    ...patch,
  };
}

test("accepts a schedule, webhook, and MCP together", () => {
  assert.equal(
    toolTriggerError(
      input({
        scheduleEnabled: true,
        scheduleCron: "0 8 * * 1-5",
        scheduleInput: '{"limit":1}',
        webhookEnabled: true,
        webhookUrl: "https://example.com/hooks/tool",
        mcpEnabled: true,
      }),
      false,
    ),
    null,
  );
});

test("an MCP schedule names the remote tool", () => {
  assert.equal(
    toolTriggerError(input({ scheduleEnabled: true, scheduleCron: "0 8 * * *", scheduleInput: "{}" }), true),
    "Name the MCP tool to call.",
  );
  assert.equal(
    toolTriggerError(
      input({
        scheduleEnabled: true,
        scheduleCron: "0 8 * * *",
        scheduleInput: '{"name":"search","arguments":{}}',
      }),
      true,
    ),
    null,
  );
});

test("rejects a webhook that is not http or https", () => {
  assert.equal(
    toolTriggerError(input({ webhookEnabled: true, webhookUrl: "ftp://example.com/hook" }), false),
    "Enter an http or https webhook URL.",
  );
});

test("reads an API body", () => {
  assert.deepEqual(readApiBody("", false), { value: {} });
  assert.deepEqual(readApiBody('{"limit":1}', false), { value: { limit: 1 } });
  assert.equal("error" in readApiBody("", true), true);
  assert.deepEqual(readMcpCall({ name: "list_folder" }), { name: "list_folder", arguments: {} });
});

test("the API body is the tool JSON, not a string inside output", () => {
  const response = toolApiResponse(
    '{"entries":[{"tag":"folder","name":"Roster","path":"/Roster"}]}',
  );
  assert.equal(response.contentType, "application/json; charset=utf-8");
  assert.equal(
    response.body,
    ['{', '  "entries": [', '    {', '      "tag": "folder",', '      "name": "Roster",', '      "path": "/Roster"', "    }", "  ]", "}"].join("\n"),
  );
  assert.equal(toolApiResponse("not json").contentType, "text/plain; charset=utf-8");
});

test("the tool run route is the public call", () => {
  assert.equal(isToolRunRequest("POST", "/api/tools/add_numbers/run"), true);
  assert.equal(isToolRunRequest("GET", "/api/tools/add_numbers/run"), false);
  assert.equal(isToolRunRequest("POST", "/api/admin/tools/add_numbers/test"), false);
});

test("X-Intx-Caller keeps a short label for Activities", () => {
  assert.equal(readToolCaller("billing-cron"), "billing-cron");
  assert.equal(readToolCaller("  nightly sync  "), "nightly sync");
  assert.equal(readToolCaller("a".repeat(80)).length, 64);
  assert.equal(readToolCaller("bad\nname"), "");
  assert.equal(readToolCaller(undefined), "");
});
