import assert from "node:assert/strict";
import test from "node:test";
import { readPickedParts, readPickFocus, readPickToggle } from "./messages.ts";
import { describePick, focusParts, pickedLabel, pickedPrompt, type PickTarget } from "./pick.ts";

function element(tag: string, text = "", parent: PickTarget | null = null): PickTarget & Record<string, unknown> {
  const attrs: Record<string, string> = {};
  const node: PickTarget & Record<string, unknown> = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: "",
    className: "",
    textContent: text,
    parentElement: parent,
    getAttribute(name: string) {
      return attrs[name] ?? null;
    },
  };
  node.attrs = attrs;
  return node;
}

function attr(node: PickTarget, name: string, value: string) {
  (node as { attrs: Record<string, string> }).attrs[name] = value;
}

test("names the component under the pointer and skips the frame boundary", () => {
  const buttonEl = element("button", "Save");
  const buttonHost = { type: "button", stateNode: buttonEl, child: null, return: null as object | null };
  const buttonType = { displayName: "@mantine/core/Button", render() {} };
  const button = {
    elementType: buttonType,
    type: function render() {},
    child: buttonHost,
    return: null as object | null,
  };
  buttonHost.return = button;
  const stack = {
    type: function Stack() {},
    elementType: function Stack() {},
    child: button,
    return: null as object | null,
  };
  button.return = stack;
  const boundary = {
    type: function InterfaceBoundary() {},
    child: stack,
    return: null as object | null,
  };
  stack.return = boundary;
  const page = { type: function Interface() {}, child: boundary, return: null as object | null };
  boundary.return = page;
  buttonEl.__reactFiber$test = buttonHost;
  attr(buttonEl, "data-intx-src", "10:40");

  const hit = describePick(buttonEl);
  assert.ok(hit);
  assert.deepEqual(
    hit?.parts.map((part) => part.component),
    ["Button", "Stack", "Interface"],
  );
  assert.equal(hit?.parts[0]?.tag, "button");
  assert.equal(hit?.parts[0]?.text, "Save");
  assert.equal(hit?.parts[0]?.src, "10:40");
  assert.equal(hit?.hosts[0], buttonEl);
});

test("collapses consecutive wrappers that share a name", () => {
  const boxEl = element("div", "Hi");
  const innerHost = { type: "div", stateNode: boxEl, child: null, return: null as object | null };
  const inner = { elementType: { displayName: "Box" }, child: innerHost, return: null as object | null };
  innerHost.return = inner;
  const outer = { elementType: { displayName: "Box" }, child: inner, return: null as object | null };
  inner.return = outer;
  boxEl.__reactFiber$test = innerHost;
  const hit = describePick(boxEl);
  assert.deepEqual(hit?.parts.map((part) => part.component), ["Box"]);
});

test("omits text that is too long to identify one part", () => {
  const node = element("p", "a".repeat(200));
  node.className = "mantine-Text-root";
  const hit = describePick(node);
  assert.equal(hit?.parts[0]?.component, "Text");
  assert.equal(hit?.parts[0]?.text, "");
});

test("uses a Mantine class when the node has no React fiber", () => {
  const stack = element("div");
  stack.className = "mantine-Stack-root";
  const button = element("button", "Save", stack);
  button.className = "mantine-Button-root extra";
  const hit = describePick(button);
  assert.deepEqual(
    hit?.parts.map((part) => part.component),
    ["Button", "Stack"],
  );
});

test("uses the tag when the node has no component name", () => {
  const node = element("button", "Save");
  attr(node, "aria-label", "Save the form");
  const hit = describePick(node);
  assert.equal(hit?.parts.length, 1);
  assert.equal(hit?.parts[0]?.component, "button");
  assert.equal(hit?.parts[0]?.text, "Save");
  assert.equal(hit?.parts[0]?.label, "Save the form");
  attr(node, "aria-label", "Save");
  assert.equal(describePick(node)?.parts[0]?.label, "");
  const bare = element("input", "");
  attr(bare, "placeholder", "Email");
  const field = describePick(bare);
  assert.equal(field?.parts[0]?.label, "Email");
});

test("ignores the page root and the document itself", () => {
  const root = element("div");
  root.id = "root";
  assert.equal(describePick(root), null);
  assert.equal(describePick(element("html")), null);
});

test("sends the selected JSX to the builder", () => {
  const parts = [
    { component: "Button", tag: "button", text: 'Save "now"', label: "" },
    { component: "Group", tag: "div", text: "", label: "" },
    { component: "Stack", tag: "div", text: "", label: "" },
  ];
  assert.equal(pickedPrompt(parts, 0), "Selected source: Button.");
  assert.equal(pickedLabel(parts[0]!), "Button: Save \"now\"");
  const source = [
    "export default function Interface() {",
    "  return (",
    "    <Stack>",
    "      <Button>Save \"now\"</Button>",
    "      <Group>",
    "        <Button>Cancel</Button>",
    "      </Group>",
    "    </Stack>",
    "  );",
    "}",
  ].join("\n");
  const saveParts = [parts[0]!, parts[2]!];
  const button = pickedPrompt(saveParts, 0, source);
  assert.match(button, /```tsx\n<Button>Save "now"<\/Button>\n```/);
  assert.doesNotMatch(button, /Text:/);
  assert.doesNotMatch(button, /Cancel/);
  const stack = pickedPrompt(saveParts, 1, source);
  assert.match(stack, /<Stack>[\s\S]*<Button>Save "now"<\/Button>[\s\S]*<\/Stack>/);
  assert.doesNotMatch(stack, /Text:/);
  const cancel = pickedPrompt([{ ...parts[0]!, text: "Cancel" }, parts[1]!, parts[2]!], 0, source);
  assert.match(cancel, /<Button>Cancel<\/Button>/);
  assert.doesNotMatch(cancel, /Save "now"/);
  const marked = pickedPrompt([{ ...parts[0]!, src: `${source.indexOf("<Button>Cancel")}:${source.indexOf("</Group>")}` }], 0, source);
  assert.match(marked, /<Button>Cancel<\/Button>/);
  assert.doesNotMatch(marked, /Text:/);
});

test("keeps the clicked part that appears in the source", () => {
  const parts = [
    { component: "ButtonGroupSection", tag: "span", text: "Save", label: "" },
    { component: "Button", tag: "button", text: "Save", label: "" },
    { component: "Stack", tag: "div", text: "", label: "" },
  ];
  const source = "return <Stack><Button>Save</Button></Stack>;";
  assert.deepEqual(focusParts(parts, source), {
    parts: [
      { component: "Button", tag: "button", text: "Save", label: "" },
      { component: "Stack", tag: "div", text: "", label: "" },
    ],
    frameIndexes: [1, 2],
  });
  assert.deepEqual(focusParts(parts, "").frameIndexes, [0, 1, 2]);
});

test("reads a picked component chain and ignores other frame messages", () => {
  const parts = readPickedParts({
    type: "intx.picked",
    parts: [{ component: "Button", tag: "button", text: "Save", label: "" }],
  });
  assert.equal(parts?.[0]?.component, "Button");
  assert.equal(readPickedParts({ type: "intx.picked", parts: [] }), null);
  assert.equal(readPickedParts({ type: "intx.picked", parts: [{ component: "render", tag: "div", text: "", label: "" }] }), null);
  assert.equal(readPickToggle({ type: "intx.pick", on: true }), true);
  assert.equal(readPickToggle({ type: "intx.size", height: 10 }), null);
  assert.equal(readPickFocus({ type: "intx.pick-focus", index: 2 }), 2);
  assert.equal(readPickFocus({ type: "intx.pick-focus", index: 8 }), null);
});
