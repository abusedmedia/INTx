import assert from "node:assert/strict";
import test from "node:test";
import {
  availableSkillName,
  draftFromFiles,
  formatSkillContext,
  mentionedSkillNames,
  nextSkillName,
  normalizeSkillName,
  slashSkills,
} from "./skills.ts";

test("names a skill as a slash token", () => {
  assert.deepEqual(normalizeSkillName(" Release Notes "), { name: "release-notes" });
  assert.deepEqual(normalizeSkillName("a"), { name: "a" });
  assert.equal("error" in normalizeSkillName("..."), true);
});

test("picks the next default skill name", () => {
  assert.equal(nextSkillName([]), "skill-1");
  assert.equal(nextSkillName(["skill-1", "skill-2"]), "skill-3");
  assert.equal(availableSkillName("release-notes", ["release-notes"]), "release-notes-2");
});

test("a folder import keeps the markdown page and the other text files", () => {
  const draft = draftFromFiles("Release Notes", [
    { path: "Release Notes/SKILL.md", text: "# Notes\n\nWrite them short.\n" },
    { path: "Release Notes/checklist.txt", text: "Ship the notes." },
    { path: "Release Notes/handbook.md", text: "The handbook." },
    { path: "Release Notes/logo.png", text: null },
    { path: "Release Notes/.DS_Store", text: "junk" },
  ]);
  assert.ok(!("error" in draft));
  if ("error" in draft) return;
  assert.equal(draft.name, "release-notes");
  assert.equal(draft.body, "# Notes\n\nWrite them short.\n");
  assert.deepEqual(
    draft.files.map((file) => file.name),
    ["checklist.txt", "handbook.md"],
  );
  assert.deepEqual(draft.skipped, ["logo.png is not a text file."]);
});

test("more than one markdown file needs SKILL.md", () => {
  const draft = draftFromFiles("notes", [
    { path: "one.md", text: "One" },
    { path: "two.md", text: "Two" },
  ]);
  assert.deepEqual(draft, {
    error: "Name the skill file SKILL.md when the folder has more than one markdown file.",
  });
});

test("a slash command uses the skill this person owns when names match", () => {
  const skills = slashSkills([
    { id: "shared", name: "notes", role: "member", updatedAt: "2026-02-01T00:00:00.000Z" },
    { id: "mine", name: "notes", role: "owner", updatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "newer", name: "release", role: "member", updatedAt: "2026-03-01T00:00:00.000Z" },
    { id: "older", name: "release", role: "member", updatedAt: "2026-01-01T00:00:00.000Z" },
  ]);
  assert.deepEqual(
    skills.map((skill) => skill.id),
    ["mine", "newer"],
  );
});

test("a message names a skill by its slash token", () => {
  const names = ["release", "release-notes"];
  assert.deepEqual(mentionedSkillNames("Use /release-notes today", names), ["release-notes"]);
  assert.deepEqual(mentionedSkillNames("/release and then /release-notes", names), ["release", "release-notes"]);
  assert.deepEqual(mentionedSkillNames("see/release-notes", names), []);
  assert.deepEqual(mentionedSkillNames("prefix /release-notes-extra", names), []);
});

test("formats the skill and its files", () => {
  const text = formatSkillContext([
    {
      name: "release-notes",
      description: "Writes the notes.",
      body: "Keep them short.",
      files: [
        { name: "checklist.txt", content: "Ship it." },
        { name: "handbook.md", content: "The handbook." },
      ],
    },
  ]);
  assert.match(text, /Follow a skill when its \/name appears/);
  assert.match(text, /Skill \/release-notes\nWrites the notes\.\n\nKeep them short\./);
  assert.match(text, /Files:\n### checklist\.txt\nShip it\.\n### handbook\.md\nThe handbook\./);
});
