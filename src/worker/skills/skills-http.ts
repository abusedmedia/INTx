import type { Context, Hono } from "hono";
import type { AppEnv } from "../auth/auth";
import { parseIdList } from "../access/groups";
import {
  addSkillFile,
  createSkill,
  createSkillFromDraft,
  deleteSkill,
  deleteSkillFile,
  listSkillGroupShares,
  listSkills,
  readSkill,
  replaceSkillShares,
  SKILL_OWNER_ONLY,
  updateSkill,
  updateSkillFile,
  type SkillRecord,
} from "./skills-db";
import {
  normalizeSkillBody,
  normalizeSkillDescription,
  normalizeSkillName,
  readSkillFile,
  type SkillDraft,
  type SkillDraftFile,
} from "./skills";

function failure(value: object): value is { error: string } {
  return "error" in value && typeof value.error === "string";
}

async function presentSkill(env: Env, skill: SkillRecord) {
  return {
    ...skill,
    groups: skill.role === "owner" ? await listSkillGroupShares(env, skill.id) : [],
  };
}

function ownerStatus(error: string): 400 | 403 {
  return error === SKILL_OWNER_ONLY ? 403 : 400;
}

async function respondSkill(
  c: Context<AppEnv>,
  skill: SkillRecord | { error: string } | null,
  missing: string,
  status: 200 | 201 = 200,
) {
  if (!skill) return c.json({ error: missing }, 404);
  if (failure(skill)) return c.json({ error: skill.error }, ownerStatus(skill.error));
  return c.json({ skill: await presentSkill(c.env, skill) }, status);
}

export function mountSkillRoutes(app: Hono<AppEnv>): void {
  app.get("/api/skills", async (c) => {
    return c.json({ skills: await listSkills(c.env, c.get("user").id) });
  });

  app.post("/api/skills", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    if (body.name === undefined && body.body === undefined && body.files === undefined) {
    const skill = await createSkill(c.env, user.id);
    return c.json({ skill: await presentSkill(c.env, skill) }, 201);
    }
    const draft = readDraft(body);
    if (failure(draft)) return c.json({ error: draft.error }, 400);
    const skill = await createSkillFromDraft(c.env, user.id, draft);
    if (failure(skill)) return c.json({ error: skill.error }, 400);
    return c.json({ skill: await presentSkill(c.env, skill), skipped: draft.skipped }, 201);
  });

  app.get("/api/skills/:skillId", async (c) => {
    const skill = await readSkill(c.env, c.get("user").id, c.req.param("skillId"));
    return respondSkill(c, skill, "Skill not found.");
  });

  app.put("/api/skills/:skillId/shares", async (c) => {
    const body = await c.req.json<{ groupIds?: unknown }>().catch(() => null);
    const groupIds = parseIdList(body?.groupIds);
    if (!groupIds) return c.json({ error: "Choose groups from this deployment." }, 400);
    const groups = await replaceSkillShares(c.env, c.get("user").id, c.req.param("skillId"), groupIds);
    if (!groups) return c.json({ error: "Skill not found." }, 404);
    if (failure(groups)) return c.json({ error: groups.error }, ownerStatus(groups.error));
    return c.json({ groups });
  });

  app.patch("/api/skills/:skillId", async (c) => {
    const body = await c.req.json<{ name?: unknown; description?: unknown; body?: unknown }>().catch(() => null);
    if (!body) return c.json({ error: "Send a name, a description, or the markdown." }, 400);
    const patch: { name?: string; description?: string; body?: string } = {};
    if (body.name !== undefined) {
      if (typeof body.name !== "string") return c.json({ error: "Name the skill with letters, numbers, and hyphens." }, 400);
      patch.name = body.name;
    }
    if (body.description !== undefined) {
      if (typeof body.description !== "string") return c.json({ error: "Write the description as text." }, 400);
      patch.description = body.description;
    }
    if (body.body !== undefined) {
      if (typeof body.body !== "string") return c.json({ error: "Write the skill in markdown." }, 400);
      patch.body = body.body;
    }
    if (patch.name === undefined && patch.description === undefined && patch.body === undefined) {
      return c.json({ error: "Send a name, a description, or the markdown." }, 400);
    }
    const skill = await updateSkill(c.env, c.get("user").id, c.req.param("skillId"), patch);
    return respondSkill(c, skill, "Skill not found.");
  });

  app.delete("/api/skills/:skillId", async (c) => {
    const deleted = await deleteSkill(c.env, c.get("user").id, c.req.param("skillId"));
    if (typeof deleted === "object") return c.json({ error: deleted.error }, ownerStatus(deleted.error));
    if (!deleted) return c.json({ error: "Skill not found." }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/skills/:skillId/files", async (c) => {
    const body = await c.req.json<{ name?: unknown; content?: unknown }>().catch(() => null);
    if (!body) return c.json({ error: "Add a text file." }, 400);
    const skill = await addSkillFile(c.env, c.get("user").id, c.req.param("skillId"), body);
    return respondSkill(c, skill, "Skill not found.", 201);
  });

  app.patch("/api/skills/:skillId/files/:fileId", async (c) => {
    const body = await c.req.json<{ content?: unknown }>().catch(() => null);
    if (!body || body.content === undefined) return c.json({ error: "Add a text file." }, 400);
    const skill = await updateSkillFile(
      c.env,
      c.get("user").id,
      c.req.param("skillId"),
      c.req.param("fileId"),
      body.content,
    );
    return respondSkill(c, skill, "File not found.");
  });

  app.delete("/api/skills/:skillId/files/:fileId", async (c) => {
    const skill = await deleteSkillFile(c.env, c.get("user").id, c.req.param("skillId"), c.req.param("fileId"));
    return respondSkill(c, skill, "File not found.");
  });
}

function readDraft(body: Record<string, unknown>): SkillDraft | { error: string } {
  if (typeof body.name !== "string") return { error: "Name the skill with letters, numbers, and hyphens." };
  const name = normalizeSkillName(body.name);
  if ("error" in name) return name;
  const description =
    body.description === undefined
      ? { description: "" }
      : typeof body.description === "string"
        ? normalizeSkillDescription(body.description)
        : { error: "Write the description as text." };
  if ("error" in description) return description;
  if (typeof body.body !== "string") return { error: "Write the skill in markdown." };
  const markdown = normalizeSkillBody(body.body);
  if ("error" in markdown) return markdown;
  if (body.files !== undefined && !Array.isArray(body.files)) return { error: "Send the skill files as a list." };
  const files: SkillDraftFile[] = [];
  for (const item of Array.isArray(body.files) ? body.files : []) {
    if (!item || typeof item !== "object") return { error: "Add a text file." };
    const record = item as { name?: unknown; content?: unknown };
    const file = readSkillFile(record);
    if ("error" in file) return file;
    files.push(file);
  }
  return { name: name.name, description: description.description, body: markdown.body, files, skipped: [] };
}
