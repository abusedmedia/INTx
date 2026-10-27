import assert from "node:assert/strict";
import test from "node:test";
import { skillPreview } from "./frontmatter.ts";

test("leaves markdown that has no frontmatter unchanged", () => {
  const source = "# Notes\n\nWrite them short.\n";
  assert.deepEqual(skillPreview(source), { frontmatter: null, markdown: source });
});

test("keeps a leading rule that never closes", () => {
  const source = "---\n# Notes\n";
  assert.deepEqual(skillPreview(source), { frontmatter: null, markdown: source });
});

test("keeps a rule that appears after the page starts", () => {
  const source = "# Notes\n\n---\n\nAfter.\n";
  assert.deepEqual(skillPreview(source), { frontmatter: null, markdown: source });
});

test("shows frontmatter fields and renders the page after them", () => {
  const preview = skillPreview(
    [
      "---",
      "name: release-notes",
      "description: >",
      "  Write the notes",
      "  in one paragraph.",
      "steps: |",
      "  one",
      "  two",
      "license: \"MIT\"",
      "---",
      "# Notes",
      "",
      "---",
      "",
      "After.",
      "",
    ].join("\n"),
  );
  assert.deepEqual(preview.frontmatter, {
    fields: [
      { key: "name", value: "release-notes" },
      { key: "description", value: "Write the notes in one paragraph." },
      { key: "steps", value: "one\ntwo" },
      { key: "license", value: "MIT" },
    ],
  });
  assert.equal(preview.markdown, "# Notes\n\n---\n\nAfter.\n");
});

test("shows frontmatter that is not a field list as its own text", () => {
  const preview = skillPreview("---\n- one\n- two\n---\n# Notes\n");
  assert.deepEqual(preview.frontmatter, { raw: "- one\n- two" });
  assert.equal(preview.markdown, "# Notes\n");
});

test("drops an empty frontmatter block", () => {
  assert.deepEqual(skillPreview("---\n---\n# Notes\n"), { frontmatter: null, markdown: "# Notes\n" });
});

test("reads frontmatter that uses carriage returns", () => {
  const preview = skillPreview("---\r\nname: notes\r\n---\r\n# Notes\r\n");
  assert.deepEqual(preview.frontmatter, { fields: [{ key: "name", value: "notes" }] });
  assert.equal(preview.markdown, "# Notes\n");
});
