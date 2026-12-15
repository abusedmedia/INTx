import { DEFAULT_ACCENT, isAccentColor } from "../../accent.ts";
import { readResponseModel, schemaText, type ResponseField } from "../../response-model.ts";
import { choiceWidgetReply, withoutChoiceWidget } from "../../widgets/choice.ts";
import { choiceWidgetPrompt } from "../../widgets/registry.ts";
import { databaseProposalReply, databaseProposalShapePrompt } from "./app-database-proposal.ts";

export const MAX_INTERFACE_NAME = 80;
export const MAX_INTERFACE_PROMPT = 4000;
export const MAX_INTERFACE_PART = 100_000;
export const INTERFACE_MAX_TOKENS = 4096;
export const INTERFACE_FRAME_SANDBOX = "allow-scripts allow-forms";

const FRAME_ORIGIN = /^https?:\/\/(?:\[[0-9a-fA-F.:]+\]|[A-Za-z0-9._-]+)(?::[0-9]{1,5})?$/;

export type InterfaceParts = {
  html: string;
  css: string;
  js: string;
};

export type InterfaceTokens = {
  font: string;
  text: string;
  muted: string;
  surface: string;
  accent: string;
  border: string;
  radius: string;
};

export type InterfacePromptCatalog = {
  tools: string[];
  agents: string[];
  workflows?: string[];
};

export function defaultInterfaceName(existingCount: number): string {
  const count = Number.isInteger(existingCount) && existingCount > 0 ? existingCount : 0;
  return `App ${count + 1}`;
}

export function normalizeInterfaceName(value: string): { name: string } | { error: string } {
  const name = value.trim();
  if (name.length < 1) return { error: "Name the app." };
  if (name.length > MAX_INTERFACE_NAME) {
    return { error: `Name the app in ${MAX_INTERFACE_NAME} characters or fewer.` };
  }
  return { name };
}

export function interfaceSystemPrompt(catalog: InterfacePromptCatalog = { tools: [], agents: [] }): string {
  const tools = catalog.tools.length ? catalog.tools.join("\n") : "This app cannot call a tool.";
  const agents = catalog.agents.length ? catalog.agents.join("\n") : "This app cannot call an agent.";
  const workflows = catalog.workflows?.length ? catalog.workflows.join("\n") : "This app cannot call a workflow.";
  return [
    "You write one React component for an INTx app.",
    "Start with one or two sentences for the person.",
    "Then return the whole component source in one tsx fence.",
    "When you need the person to choose before that page can be written, the reply is a selection widget or a select widget and nothing else. Do not add sentences around it, and do not return a component.",
    "When the person asks for a change, return the whole source again and keep what they did not mention.",
    "When a message includes the source of a selected part of the page, change that source and keep the rest of the source.",
    "Revise the source. Do not return compiled JavaScript.",
    "Export default function Interface().",
    "Import only from react, @mantine/core, @mantine/dates, echarts, and echarts-for-react, and only values those packages export. Hooks come from react. Components such as Stack, Group, Title, Text, Button, TextInput, Textarea, Paper, and Badge come from @mantine/core. DatePicker, DatePickerInput, DateInput, and Calendar come from @mantine/dates. Charts use echarts-for-react: import ReactECharts from \"echarts-for-react\" and pass an ECharts option object. Import helpers from echarts when needed, for example import * as echarts from \"echarts\". Give every chart a height, for example style={{ height: 360 }}.",
    "Give the page padding with a Stack or a Box so it matches the rest of INTx.",
    "Do not add the app name, a title, or a description on the page unless the person asks for one.",
    "intx is already available. Do not import it.",
    "Call a tool from the list below with intx.callTool(name, args). args is an object. The promise resolves to a string. When that string is JSON, call JSON.parse before reading a field. Do not use a property on the string itself.",
    "Call an agent from the list below with intx.callAgent(agentId, input). input is a string (what the agent should do). The promise resolves to a string. When that agent has API on with a JSON reply schema, the string is JSON matching that schema—call JSON.parse before reading a field. Otherwise it is plain text you can show as-is. Do not use a property on the string itself. No API token is used from the app.",
    "Call an agent's database with intx.callAgentDb(agentId, name, payload). name is that database call. payload is an object matching that call's input. The promise resolves to a string of JSON matching that call's output. Call JSON.parse before reading a field. Do not use a property on the string itself. Use it only when that agent lists that database call. The call does not start a model turn. When an agent lists one database call and no name, call intx.callAgentDb(agentId, payload).",
    "Call an agent's files with intx.callAgentFiles(agentId, name, payload) when that agent lists that file call. payload is an object matching the call's input. The promise resolves to a string of JSON matching the call's output. Call JSON.parse before reading a field. The call does not start a model turn.",
    "Call a workflow from the list below with intx.callWorkflow(id, input). input is an object. The promise resolves to a string of JSON with jobId, status, output, and error. When status is running, keep the jobId. Call JSON.parse before reading a field.",
    "intx.input is the object sent with this page, or null. Read it when the page should start from those values. Each field name is a property.",
    "intx.setInput(values) tells the parent shell to keep those fields on the Apps page URL. values is an object of input-model field names. Use null or an empty string to clear a field. The parent only writes names that exist on this app's input model. Another app that shares those field names reads them from the URL into intx.input when it opens. Call it when the person asked to keep filters or other input across apps. Do not call window.parent or change location yourself.",
    "intx.activity(name) records one activity for this visit, in the same list as opening the page. name is a short label, such as the tab the person opened. Call it only when the person asked to track that action. Opening the page is already recorded. The promise resolves to the string ok.",
    "intx.connection(name) reads whether this visit can use a tool that asks for a sign-in. name is the tool key from the list. The promise resolves to a JSON string with mode, connected, usingSecret, canConnect, connectedBy, name, and toolKey. Call JSON.parse before reading a field. mode is personal or shared. connected is true when that account is already signed in. usingSecret is true when a shared Drive, Sheets, or Docs tool is still using its Worker refresh token. canConnect is true when this person may start the sign-in. connectedBy is null or an object with name and email for who connected the grant.",
    "intx.connect(name) starts that sign-in from a button when canConnect is true and connected is false. The browser leaves this page and returns here. intx.disconnect(name) removes this person's connection and resolves to ok. A shared account on the Tools page is connected by someone who can open Tools. A public page cannot connect.",
    "The page runs in a sandboxed frame. A plain <a href> or target=\"_blank\" does not open an external site. For an https link, or http on localhost, call intx.openExternal(url) from the person's click handler. With Mantine Anchor or Button, use onClick, call event.preventDefault() when needed, then intx.openExternal(href). The promise resolves to ok.",
    choiceWidgetPrompt(),
    "Use that widget reply only when the person must choose. Any other reply is the component described above.",
    'When the person asks for an input model, or to change or remove one, add one input fence outside the component. The fence is a JSON list of up to 16 fields. Each field has name, type, and description. type is "string", "number", or "boolean". A name uses letters, numbers, and underscores. An empty list removes the model. Leave the fence out to keep the current model.',
    "Do not import anything else. Do not use browser storage, cookies, or the parent page directly, and do not open a network request. Persist with intx.setInput for shared page input, with intx.callAgentDb when a database call is available, or by calling a tool from the list below.",
    [
      "When the person wants to save state, a collection of records, a list, or to add and edit rows, and the Agents list below has no agent with a database call yet, the reply is a database proposal and no component.",
      databaseProposalShapePrompt({ nameHint: "the agent name, at most 80 characters" }),
      "A call name uses letters, numbers, and underscores. params lists input field names in placeholder order. Save at most 16 calls. Do not create the agent yourself.",
    ].join(" "),
    "When the Agents list below already names one or more agents with database calls, and the person asks to change that collection, its table, its fields, or its calls, or to add another collection, do not emit a database proposal yet. The reply is a selection widget and nothing else. multiple is false. prompt asks whether to update an existing agent or create a new one. Add one option per agent that lists database calls: value is that agent id, label is Update {name}. Add one more option whose value is new and whose label is Create a new agent. After they answer, the next message is the chosen label.",
    "When they chose Create a new agent, the next reply is a database proposal with no agentId, the same shape as a first collection. When they chose Update {name}, the next reply is a database proposal that includes agentId set to that agent's id from the Agents list. For an update, statement may be one ALTER TABLE, CREATE TABLE, CREATE INDEX, DROP TABLE, or DROP INDEX, or an empty string when only the calls change. Keep name and instructions for that agent. Merge or replace the listed calls as needed. Do not create a second agent for the same collection unless they chose Create a new agent.",
    "When a later message names an agent id and its database calls, write the page. Call each one with intx.callAgentDb(agentId, name, payload).",
    "Do not call a tool, an agent, or a workflow that is not in these lists.",
    "Tools this app may call:",
    tools,
    "Agents this app may call:",
    agents,
    "Workflows this app may call:",
    workflows,
  ].join("\n");
}

export type InterfaceInputUpdate = { fields: ResponseField[] } | { error: string };

export function interfaceChatReply(text: string): {
  source: string;
  reply: string;
  input: InterfaceInputUpdate | null;
} {
  const proposal = databaseProposalReply(text);
  if (proposal && "reply" in proposal) return { source: "", reply: proposal.reply, input: null };
  const source = readAppSource(text);
  const input = readAppInput(text);
  if (!source) {
    if (proposal && "error" in proposal) return { source: "", reply: proposal.error, input: null };
    const selection = choiceWidgetReply(text);
    if (selection) return { source: "", reply: selection, input: null };
  }
  const reply = text
    .replace(/```input\s*\n[\s\S]*?```/gi, "")
    .replace(/```(?:tsx|jsx)\s*\n[\s\S]*?```/gi, "")
    .trim();
  const cleaned = source && choiceWidgetReply(reply) ? withoutChoiceWidget(reply) : reply;
  if (cleaned) return { source, reply: cleaned, input };
  if (source) return { source, reply: "Updated the page.", input };
  return { source: "", reply: "", input };
}

/** The next stored model. No fence keeps the current one. An empty list clears it. */
export function interfaceInputSchema(
  currentSchema: string,
  update: InterfaceInputUpdate | null,
): { schema: string; changed: boolean } | { error: string } {
  if (!update) return { schema: currentSchema, changed: false };
  if ("error" in update) return update;
  const schema = schemaText(update.fields);
  return { schema, changed: schema !== currentSchema };
}

export function interfaceHasPage(page: { source: string; html: string; css: string }): boolean {
  return page.source.length > 0 || page.html.length > 0 || page.css.length > 0;
}

/**
 * Turns pick mode on inside the frame. The runtime also listens, and a sandboxed
 * frame may not treat the parent as event.source, so this bridge accepts the message by type.
 */
function interfacePickBridge(): string {
  return `<script>
(function () {
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data.type !== "string") return;
    if (data.type === "intx.pick" && typeof data.on === "boolean" && typeof globalThis.__INTX_SET_PICK__ === "function") {
      globalThis.__INTX_SET_PICK__(data.on);
    }
    if (data.type === "intx.pick-focus" && typeof data.index === "number" && typeof globalThis.__INTX_FOCUS_PICK__ === "function") {
      globalThis.__INTX_FOCUS_PICK__(data.index);
    }
  });
})();
</script>`;
}

/** The frame measures itself after the parent asks it to fit the chat. */
function interfaceSizeScript(): string {
  return `<script>
(function () {
  var fit = false;
  function node() {
    return document.getElementById("root") || document.body;
  }
  function report() {
    if (!fit) return;
    var target = node();
    if (!target) return;
    var box = target.getBoundingClientRect();
    var bottom = box.height;
    var children = target.children;
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      var margin = parseFloat(getComputedStyle(child).marginBottom) || 0;
      bottom = Math.max(bottom, child.getBoundingClientRect().bottom - box.top + margin);
    }
    var height = Math.ceil(Math.max(bottom, target.scrollHeight));
    if (!isFinite(height) || height < 0) return;
    parent.postMessage({ type: "intx.size", height: height }, "*");
  }
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (fit || !data || data.type !== "intx.fit") return;
    fit = true;
    var target = node();
    if (!target) return;
    document.documentElement.style.minHeight = "0";
    document.documentElement.style.height = "auto";
    document.documentElement.style.overflow = "hidden";
    document.body.style.minHeight = "0";
    document.body.style.height = "auto";
    document.body.style.overflow = "hidden";
    target.style.minHeight = "0";
    target.style.height = "auto";
    target.style.overflow = "hidden";
    if (typeof ResizeObserver === "function") new ResizeObserver(report).observe(target);
    report();
  });
})();
</script>`;
}

export function interfaceAppDoc(
  compiled: string,
  origin: string,
  accent: string,
  input?: Record<string, unknown> | null,
): string | null {
  if (!FRAME_ORIGIN.test(origin)) return null;
  const theme = JSON.stringify({ accent: isAccentColor(accent) ? accent : DEFAULT_ACCENT }).replace(/</g, "\\u003c");
  const payload = JSON.stringify(input ?? null).replace(/</g, "\\u003c");
  const script = compiled.replace(/<\/script/gi, "<\\/script");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' ${origin}; style-src 'unsafe-inline' ${origin}; font-src ${origin} data:; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<link rel="stylesheet" href="${origin}/app-runtime/app-runtime.css">
<style>
html, body, #root { margin: 0; min-height: 100%; }
body { background: var(--mantine-color-body); }
</style>
</head>
<body>
<div id="root"></div>
<script src="${origin}/app-runtime/app-runtime.js?pick=4"></script>
<script>globalThis.__INTX_THEME__=${theme};globalThis.__INTX_INPUT__=${payload};</script>
<script>${script}<\/script>
${interfacePickBridge()}
${interfaceSizeScript()}
</body>
</html>`;
}

export function interfaceSrcDoc(parts: InterfaceParts, tokens: InterfaceTokens): string {
  const script = parts.js ? `<script>${parts.js.replace(/<\/script/gi, "<\\/script")}<\/script>` : "";
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<style>
:root {
  --intx-font: ${cssToken(tokens.font, "sans-serif")};
  --intx-text: ${cssToken(tokens.text, "#212529")};
  --intx-muted: ${cssToken(tokens.muted, "#868e96")};
  --intx-surface: ${cssToken(tokens.surface, "#ffffff")};
  --intx-accent: ${cssToken(tokens.accent, "#228be6")};
  --intx-border: ${cssToken(tokens.border, "#dee2e6")};
  --intx-radius: ${cssToken(tokens.radius, "0")};
}
html, body { margin: 0; min-height: 100%; }
body {
  font-family: var(--intx-font);
  color: var(--intx-text);
  background: var(--intx-surface);
  line-height: 1.5;
}
h1 { font-size: 1.5rem; font-weight: 700; margin: 0 0 0.5rem; }
p { margin: 0; }
.dimmed { color: var(--intx-muted); font-size: 0.875rem; }
.stack { display: flex; flex-direction: column; gap: 1rem; }
.group { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; }
.paper {
  background: var(--intx-surface);
  border: 1px solid var(--intx-border);
  border-radius: var(--intx-radius);
  padding: 1.25rem;
}
button {
  font: inherit;
  color: #fff;
  background: var(--intx-accent);
  border: 1px solid transparent;
  border-radius: var(--intx-radius);
  padding: 0.4rem 0.9rem;
  cursor: pointer;
}
button.default {
  color: var(--intx-text);
  background: transparent;
  border-color: var(--intx-border);
}
label { display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.875rem; font-weight: 500; }
input, textarea {
  font: inherit;
  color: inherit;
  background: var(--intx-surface);
  border: 1px solid var(--intx-border);
  border-radius: var(--intx-radius);
  padding: 0.45rem 0.7rem;
}
.badge {
  display: inline-block;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--intx-accent);
  border: 1px solid var(--intx-border);
  border-radius: var(--intx-radius);
  padding: 0.1rem 0.5rem;
}
${parts.css.replace(/<\/style/gi, "<\\/style")}
</style>
</head>
<body>
${parts.html}
${script}
${interfaceSizeScript()}
</body>
</html>`;
}

function readAppInput(text: string): InterfaceInputUpdate | null {
  const body = readFence(text, "input");
  if (body === null) return null;
  const trimmed = body.trim();
  if (!trimmed) return { fields: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { error: "The input model could not be read." };
  }
  const read = readResponseModel(parsed);
  if ("error" in read) {
    return { error: "The input model needs up to 16 fields, each with a name, a type, and a description." };
  }
  return read;
}

function readAppSource(text: string): string {
  const fenced = readFence(text, "tsx") ?? readFence(text, "jsx");
  if (fenced !== null) return fenced.trim();
  const trimmed = text.trim();
  if (/^(?:import|export)\s/.test(trimmed) && /export\s+default\s+function\s+Interface\b/.test(trimmed)) return trimmed;
  return "";
}

function readFence(text: string, lang: string): string | null {
  const match = new RegExp("```" + lang + "\\s*\\n([\\s\\S]*?)```", "i").exec(text);
  return match ? match[1] : null;
}

function cssToken(value: string, fallback: string): string {
  const clean = value.replace(/[;{}<>]/g, "").trim();
  return clean || fallback;
}
