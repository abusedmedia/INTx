import assert from "node:assert/strict";
import test from "node:test";
import { assembleBundle, assembleToolExport, orderWorkflowRefs, type ExportSources } from "./bundle.ts";
import { acceptedSchema, parseExportDocument, refToken } from "./format.ts";
import { stepsFromPortable } from "./portable-steps.ts";
import { resolveToolRef, type ToolCandidate } from "./tool-resolve.ts";

const agentId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const workflowId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const appId = "cccccccc-cccc-cccc-cccc-cccccccccccc";

function sources(): ExportSources {
  return {
    agents: [
      {
        id: agentId,
        name: "Store",
        instructions: "Keep records.",
        provider: "cloudflare",
        model: "@cf/test",
        sharing: "shared",
        calls: [],
        schema: ["CREATE TABLE notes (id TEXT)"],
        toolKeys: ["tool_mail"],
        agents: [],
        workflowIds: [workflowId],
      },
    ],
    apps: [
      {
        id: appId,
        name: "MiniCamp",
        source: `intx.callAgentDb("${agentId}", "list", {})`,
        inputSchema: "",
        provider: "",
        model: "",
        toolKeys: [],
        agents: [{ id: agentId, plainLanguage: false, calls: ["list"] }],
        workflowIds: [workflowId],
      },
    ],
    workflows: [
      {
        id: workflowId,
        name: "Digest",
        description: "",
        inputSchema: "{}",
        outputMap: "",
        enabled: true,
        steps: [
          {
            id: "s_abcd1234",
            name: "Save",
            toolKey: "",
            agentId,
            callName: "list",
            args: { agent: agentId },
            retries: 1,
          },
          {
            id: "s_abcd1235",
            name: "Notify",
            toolKey: "missing_tool",
            args: {},
            retries: 1,
          },
        ],
      },
    ],
    tools: new Map([["tool_mail", { pluginKey: "http_request", name: "Mail" }]]),
  };
}

test("a bundle keeps the app, its agent, and its workflow", () => {
  const doc = assembleBundle(sources(), { kind: "app", id: appId }, true);
  assert.equal("error" in doc, false);
  if ("error" in doc) return;
  assert.deepEqual(
    doc.items.map((item) => item.kind).sort(),
    ["agent", "app", "workflow"],
  );
  const app = doc.items.find((item) => item.kind === "app");
  assert.ok(app && app.kind === "app");
  assert.match(app.payload.source, /__INTX_REF_agent:/);
  assert.equal(app.payload.source.includes(agentId), false);
  const workflow = doc.items.find((item) => item.kind === "workflow");
  assert.ok(workflow && workflow.kind === "workflow");
  assert.equal(workflow.payload.steps.some((step) => step.name === "Notify"), false);
  assert.match(doc.warnings.join("\n"), /Notify/);
  const save = workflow.payload.steps.find((step) => step.name === "Save");
  assert.equal(typeof save?.agentRef, "string");
  assert.match(JSON.stringify(save?.args), /__INTX_REF_agent:/);
  const parsed = parseExportDocument(doc);
  assert.equal("error" in parsed, false);
});

test("an item export leaves dependencies as external links", () => {
  const doc = assembleBundle(sources(), { kind: "app", id: appId }, false);
  assert.equal("error" in doc, false);
  if ("error" in doc) return;
  assert.deepEqual(
    doc.items.map((item) => item.kind),
    ["app"],
  );
  assert.equal(doc.edges.some((edge) => edge.rel === "agent" && edge.external === true), true);
  assert.match(doc.warnings.join("\n"), /not in this file/);
});

test("a tool export round-trips through the parser", () => {
  const doc = assembleToolExport({
    kind: "instance",
    name: "Mail API",
    description: "Send mail.",
    pluginKey: "http_request",
    settings: { url: "https://example.test" },
    folder: "",
    starred: false,
    enabled: true,
    followup: null,
    presets: [],
  });
  assert.equal(doc.primary.kind, "tool");
  const parsed = parseExportDocument(doc);
  assert.equal("error" in parsed, false);
});

test("tool matching needs one enabled tool with that plugin and name", () => {
  const tools: ToolCandidate[] = [
    { key: "a1", pluginKey: "http_request", name: "Mail" },
    { key: "c1", pluginKey: "code", name: "Mail" },
    { key: "a2", pluginKey: "http_request", name: "Other" },
  ];
  assert.deepEqual(resolveToolRef({ pluginKey: "http_request", name: "Mail" }, tools), { key: "a1" });
  assert.deepEqual(resolveToolRef({ pluginKey: "code", name: "Mail" }, tools), { key: "c1" });
  assert.deepEqual(resolveToolRef({ pluginKey: "http_request", name: "Missing" }, tools), { missing: true });
  assert.deepEqual(
    resolveToolRef({ pluginKey: "http_request", name: "Mail" }, [
      ...tools,
      { key: "a3", pluginKey: "http_request", name: "Mail" },
    ]),
    { ambiguous: true },
  );
  assert.equal(refToken("agent", "store"), "__INTX_REF_agent:store__");
});

test("import remaps agent steps and omits a tool that did not resolve", () => {
  const warnings: string[] = [];
  const steps = stepsFromPortable(
    [
      {
        id: "s_abcd1234",
        name: "Save",
        args: { note: "__INTX_REF_agent:store__" },
        retries: 1,
        agentRef: "store",
        callName: "list",
      },
      {
        id: "s_abcd1235",
        name: "Notify",
        args: {},
        retries: 1,
        tool: { pluginKey: "http_request", name: "Mail" },
      },
    ],
    new Map([["store", agentId]]),
    new Map(),
    new Map(),
    warnings,
  );
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(steps.length, 1);
  assert.equal(steps[0]?.agentId, agentId);
  assert.equal((steps[0]?.args as { note: string }).note, agentId);
  assert.match(warnings.join("\n"), /Notify/);
});

test("workflow calls are ordered callee first and a cycle is refused", () => {
  const ordered = orderWorkflowRefs([
    {
      ref: "parent",
      kind: "workflow",
      payload: {
        name: "Parent",
        description: "",
        inputSchema: "{}",
        outputMap: "",
        enabled: true,
        steps: [{ id: "s_abcd1234", name: "Call", args: {}, retries: 1, workflowRef: "child" }],
      },
    },
    {
      ref: "child",
      kind: "workflow",
      payload: {
        name: "Child",
        description: "",
        inputSchema: "{}",
        outputMap: "",
        enabled: true,
        steps: [],
      },
    },
  ]);
  assert.deepEqual(ordered, ["child", "parent"]);
  const cycle = orderWorkflowRefs([
    {
      ref: "loop",
      kind: "workflow",
      payload: {
        name: "Loop",
        description: "",
        inputSchema: "{}",
        outputMap: "",
        enabled: true,
        steps: [{ id: "s_abcd1234", name: "Call", args: {}, retries: 1, workflowRef: "loop" }],
      },
    },
  ]);
  assert.equal("error" in cycle, true);
});

test("schema that cannot be recreated is left out of the file", () => {
  const input = sources();
  input.agents[0]!.schema = ["CREATE TABLE notes (id TEXT)", "CREATE VIRTUAL TABLE search USING fts5(body)"];
  const doc = assembleBundle(input, { kind: "agent", id: agentId }, false);
  assert.equal("error" in doc, false);
  if ("error" in doc) return;
  const agent = doc.items.find((item) => item.kind === "agent");
  assert.ok(agent && agent.kind === "agent");
  assert.deepEqual(agent.payload.schema, ["CREATE TABLE notes (id TEXT)"]);
  assert.match(doc.warnings.join("\n"), /left out schema/);
  assert.equal("error" in parseExportDocument(doc), false);
});

test("schema import accepts one create and refuses other statements", () => {
  assert.deepEqual(acceptedSchema(["CREATE TABLE notes (id TEXT)"]), ["CREATE TABLE notes (id TEXT)"]);
  assert.equal("error" in acceptedSchema(["DROP TABLE notes"]), true);
  assert.equal("error" in acceptedSchema(["CREATE TABLE cf_secret (id TEXT)"]), true);
  const parsed = parseExportDocument({ format: "intx.export", version: 2, items: [] });
  assert.equal("error" in parsed, true);
});
