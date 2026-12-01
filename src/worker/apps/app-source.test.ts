import assert from "node:assert/strict";
import test from "node:test";
import { readAppFrameHeight } from "../../app-runtime/messages.ts";
import { choiceWidgetPrompt, widgetPrompt } from "../../widgets/registry.ts";
import { craftedToolPrompt } from "../tools/crafted-source.ts";
import { followupPrompt } from "../tools/followup-source.ts";
import {
  INTERFACE_FRAME_SANDBOX,
  interfaceAppDoc,
  interfaceChatReply,
  interfaceInputSchema,
  interfaceSrcDoc,
  defaultInterfaceName,
  interfaceSystemPrompt,
} from "./app-source.ts";

const tokens = {
  font: "sans-serif",
  text: "#111",
  muted: "#888",
  surface: "#fff",
  accent: "#228be6",
  border: "#dee2e6",
  radius: "8px",
};

test("builds a frame document and keeps a closing script tag inside the script", () => {
  const doc = interfaceSrcDoc({ html: "<p>Hi</p>", css: "p{}", js: "const tag = '</script>'" }, tokens);
  assert.match(doc, /<p>Hi<\/p>/);
  assert.match(doc, /--intx-accent: #228be6/);
  assert.match(doc, /connect-src 'none'/);
  assert.doesNotMatch(doc, /<\/script>'/);
  assert.match(doc, /<\\\/script>/);
  assert.match(doc, /intx\.fit/);
  assert.match(doc, /intx\.size/);
});

test("reads a short reply and keeps the component beside it", () => {
  const turned = interfaceChatReply(
    ["Made the title larger.", "```tsx", "export default function Interface() { return null }", "```"].join("\n"),
  );
  assert.equal(turned.reply, "Made the title larger.");
  assert.match(turned.source, /function Interface/);
  assert.equal(interfaceChatReply("```tsx\nexport default function Interface(){return null}\n```").reply, "Updated the page.");
  assert.equal(interfaceChatReply("I cannot do that.").source, "");
  assert.equal(interfaceChatReply("I cannot do that.").input, null);
});

test("stores a database proposal as the reply and leaves the page unchanged", () => {
  const widget = {
    type: "database",
    content: {
      name: "Places",
      instructions: "Keep a list of places.",
      statement: "CREATE TABLE places (name TEXT)",
      calls: [
        {
          name: "list",
          inputSchema: '{"type":"object","properties":{}}',
          outputSchema:
            '{"type":"array","items":{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}}',
          statement: "SELECT name FROM places",
          params: [],
        },
      ],
    },
  };
  const turned = interfaceChatReply(`Use a database.\n${JSON.stringify(widget)}`);
  assert.equal(turned.source, "");
  assert.equal(turned.input, null);
  const stored = JSON.parse(turned.reply) as { type: string; content: { calls: { name: string }[] } };
  assert.equal(stored.type, "database");
  assert.equal(stored.content.calls[0]?.name, "list");
  const invalid = interfaceChatReply(JSON.stringify({ type: "database", content: { name: "Places" } }));
  assert.equal(invalid.source, "");
  assert.match(invalid.reply, /Name the agent|instructions|CREATE TABLE|database/);
});

test("stores a selection widget as the reply and leaves the page unchanged", () => {
  const widget = {
    type: "selection",
    content: {
      multiple: false,
      prompt: "Who can read it?",
      options: [
        { value: "user", label: "Only the signed-in person" },
        { value: "app", label: "Everyone who can open the app" },
      ],
    },
  };
  const turned = interfaceChatReply(`Choose below.\n${JSON.stringify(widget)}`);
  assert.equal(turned.source, "");
  assert.equal(turned.input, null);
  assert.deepEqual(JSON.parse(turned.reply), widget);
  const fenced = interfaceChatReply(["```json", JSON.stringify({ ...widget, extra: true }), "```"].join("\n"));
  assert.equal(fenced.source, "");
  assert.deepEqual(JSON.parse(fenced.reply), widget);
  const page = interfaceChatReply(
    ["Kept the page.", JSON.stringify(widget), "```tsx", "export default function Interface() { return null }", "```"].join(
      "\n",
    ),
  );
  assert.match(page.source, /function Interface/);
  assert.equal(page.reply, "Kept the page.");
});

test("stores a select widget when the choice has more than 5 options", () => {
  const options = Array.from({ length: 6 }, (_, index) => ({ value: `v${index}`, label: `L${index}` }));
  const widget = { type: "select", content: { multiple: false, prompt: "Which?", options } };
  const turned = interfaceChatReply(JSON.stringify(widget));
  assert.equal(turned.source, "");
  assert.deepEqual(JSON.parse(turned.reply), widget);
  const rewritten = interfaceChatReply(
    JSON.stringify({ type: "selection", content: { multiple: true, options } }),
  );
  assert.equal(JSON.parse(rewritten.reply).type, "select");
  const short = interfaceChatReply(
    JSON.stringify({
      type: "select",
      content: { multiple: false, options: [{ value: "user", label: "Only me" }] },
    }),
  );
  assert.equal(JSON.parse(short.reply).type, "selection");
});

test("reads an input model fence and keeps it out of the reply", () => {
  const turned = interfaceChatReply(
    [
      "The form starts from the person.",
      "```input",
      JSON.stringify([
        { name: "name", type: "string", description: "Person name" },
        { name: "age", type: "number", description: "Age" },
      ]),
      "```",
      "```tsx",
      "export default function Interface() { return null }",
      "```",
    ].join("\n"),
  );
  assert.equal(turned.reply, "The form starts from the person.");
  assert.match(turned.source, /function Interface/);
  assert.ok(turned.input && "fields" in turned.input);
  if (!turned.input || !("fields" in turned.input)) return;
  assert.deepEqual(
    turned.input.fields.map((field) => field.name),
    ["name", "age"],
  );
  const stored = interfaceInputSchema("", turned.input);
  assert.equal("changed" in stored && stored.changed, true);
  if (!("schema" in stored)) return;
  assert.match(stored.schema, /"name"/);
  assert.deepEqual(interfaceInputSchema(stored.schema, null), { schema: stored.schema, changed: false });
  assert.deepEqual(interfaceInputSchema(stored.schema, { fields: [] }), { schema: "", changed: true });
  const broken = interfaceChatReply("```input\n{not json}\n```");
  assert.equal(broken.input && "error" in broken.input, true);
});

test("builds a react frame that cannot open its own connection", () => {
  const doc = interfaceAppDoc("const tag = '</script>'", "http://localhost:5173", "red");
  assert.ok(doc);
  if (!doc) return;
  assert.match(doc, /connect-src 'none'/);
  assert.match(doc, /script-src 'unsafe-inline' http:\/\/localhost:5173/);
  assert.match(doc, /src="http:\/\/localhost:5173\/app-runtime\/app-runtime.js\?pick=4"/);
  assert.match(doc, /__INTX_SET_PICK__/);
  assert.match(doc, /intx\.pick/);
  assert.match(doc, /"accent":"red"/);
  assert.match(doc, /__INTX_INPUT__=null/);
  assert.doesNotMatch(doc, /<\/script>'/);
  assert.equal(interfaceAppDoc("return null", "javascript:alert(1)", "red"), null);
  assert.equal(interfaceAppDoc("return null", "http://localhost:5173/api", "red"), null);
  assert.match(interfaceAppDoc("return null", "http://localhost:5173", "nope") ?? "", /"accent":"red"/);
  const filled = interfaceAppDoc("return null", "http://localhost:5173", "red", { name: "A<b>" });
  assert.match(filled ?? "", /__INTX_INPUT__=\{"name":"A\\u003cb>"\}/);
  assert.equal(INTERFACE_FRAME_SANDBOX, "allow-scripts allow-forms");
  assert.match(doc, /intx\.fit/);
  assert.match(doc, /intx\.size/);
});

test("reads a frame height and caps it", () => {
  assert.equal(readAppFrameHeight({ type: "intx.size", height: 320.2 }), 321);
  assert.equal(readAppFrameHeight({ type: "intx.size", height: 9000 }), 8000);
  assert.equal(readAppFrameHeight({ type: "intx.size", height: -1 }), null);
  assert.equal(readAppFrameHeight({ type: "intx.fit" }), null);
});

test("tells the model to write a component and names the tools it may call", () => {
  const prompt = interfaceSystemPrompt({
    tools: ["current_datetime (Clock): The time."],
    agents: ["abc (Notes)"],
  });
  assert.match(prompt, /Export default function Interface\(\)/);
  assert.match(prompt, /return the whole component source/);
  assert.match(prompt, /selected part of the page/);
  assert.match(prompt, /keep the rest of the source/);
  assert.match(prompt, /Do not return compiled JavaScript/);
  assert.match(prompt, /Do not add the app name, a title, or a description on the page unless the person asks for one/);
  assert.match(prompt, /@mantine\/dates/);
  assert.match(prompt, /DatePicker/);
  assert.match(prompt, /echarts-for-react/);
  assert.match(prompt, /import ReactECharts from "echarts-for-react"/);
  assert.match(prompt, /import \* as echarts from "echarts"/);
  assert.match(prompt, /intx\.callTool/);
  assert.match(prompt, /intx\.activity\(name\)/);
  assert.match(prompt, /Opening the page is already recorded/);
  assert.match(prompt, /The promise resolves to a string/);
  assert.match(prompt, /call JSON\.parse before reading a field/);
  assert.match(prompt, /Do not use a property on the string itself/);
  assert.match(prompt, /intx_store read returns the stored JSON text/);
  assert.match(prompt, /string "null" when nothing is saved/);
  assert.match(prompt, /Compare the raw string to "null"/);
  assert.match(prompt, /intx\.callAgent/);
  assert.match(prompt, /input is a string/);
  assert.match(prompt, /intx\.callAgentDb\(agentId, name, payload\)/);
  assert.match(prompt, /does not start a model turn/);
  assert.match(prompt, /collection of records/);
  assert.match(prompt, /"type":"database"/);
  assert.match(prompt, /inputSchema and outputSchema are JSON Schema objects/);
  assert.match(prompt, /Do not write them as strings/);
  assert.match(prompt, /Use "number" for ids and counts, not "integer"/);
  assert.match(prompt, /"after_id":\{"type":"number"/);
  assert.match(prompt, /"inputSchema":\{"type":"object"/);
  assert.doesNotMatch(prompt, /"inputSchema":"\{/);
  assert.match(prompt, /already names one or more agents with database calls/);
  assert.match(prompt, /Create a new agent/);
  assert.match(prompt, /agentId set to that agent's id/);
  assert.match(prompt, /save one small value/);
  assert.match(prompt, /call JSON\.parse before reading a field/);
  assert.match(prompt, /intx\.input is the object sent with this page, or null/);
  assert.match(prompt, /the reply is a selection widget or a select widget and nothing else/);
  assert.ok(prompt.includes(choiceWidgetPrompt()));
  assert.ok(craftedToolPrompt().includes(choiceWidgetPrompt()));
  assert.ok(followupPrompt().includes(choiceWidgetPrompt()));
  assert.doesNotMatch(prompt, /one JSON object and nothing else/);
  assert.doesNotMatch(craftedToolPrompt(), /one JSON object and nothing else/);
  assert.doesNotMatch(followupPrompt(), /one JSON object and nothing else/);
  assert.ok(widgetPrompt().includes(choiceWidgetPrompt()));
  assert.match(prompt, /Use that widget reply only when the person must choose/);
  assert.match(prompt, /\{"type":"selection"/);
  assert.match(prompt, /at most 5 options/);
  assert.match(prompt, /The chat renders a selection widget in place of text/);
  assert.match(prompt, /render intx\.Selection/);
  assert.match(prompt, /multiple true renders a checkbox/);
  assert.match(prompt, /multiple false renders a radio button/);
  assert.match(prompt, /\{"type":"select"/);
  assert.match(prompt, /more than 5 options/);
  assert.match(prompt, /render intx\.Select/);
  assert.match(prompt, /dropdown that keeps one option/);
  assert.match(prompt, /dropdown that keeps every chosen option/);
  assert.match(prompt, /onChange receives the selection/);
  assert.match(prompt, /The next message is the label of each chosen option/);
  assert.match(prompt, /one input fence/);
  assert.match(prompt, /Leave the fence out to keep the current model/);
  assert.match(prompt, /API on with a JSON reply schema/);
  assert.match(prompt, /Otherwise it is plain text/);
  assert.match(prompt, /Persist with intx\.setInput for shared page input/);
  assert.match(prompt, /they have not said who can read it/);
  assert.match(prompt, /the reply is a selection widget and no component/);
  assert.match(prompt, /option value is "user"/);
  assert.match(prompt, /option value is "app"/);
  assert.match(prompt, /scope "user"/);
  assert.match(prompt, /scope "app"/);
  assert.match(prompt, /Do not send a user id/);
  assert.match(prompt, /Do not use browser storage/);
  assert.match(prompt, /intx\.setInput\(values\)/);
  assert.match(prompt, /Tools this app may call/);
  assert.match(prompt, /Agents this app may call/);
  assert.match(prompt, /current_datetime \(Clock\)/);
  assert.match(prompt, /abc \(Notes\)/);
  assert.doesNotMatch(prompt, /section\.paper/);
  const empty = interfaceSystemPrompt();
  assert.match(empty, /cannot call a tool/);
  assert.match(empty, /cannot call an agent/);
  assert.equal(defaultInterfaceName(0), "App 1");
  assert.equal(defaultInterfaceName(2), "App 3");
});
