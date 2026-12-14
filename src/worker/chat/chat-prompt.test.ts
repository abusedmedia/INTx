import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { widgetPrompt } from "../../widgets/registry.ts";
import { buildAgentSystemPrompt } from "./chat-prompt.ts";

describe("buildAgentSystemPrompt", () => {
  it("uses agent instructions as the system prompt and asks for a widget", () => {
    const prompt = buildAgentSystemPrompt("You are a pirate.", []);
    assert.equal(prompt, ["You are a pirate.", "", widgetPrompt()].join("\n"));
  });

  it("lists each tool name and description on its own line", () => {
    const prompt = buildAgentSystemPrompt("Be brief.", [
      {
        name: "current_datetime",
        description: "Returns the current date and time.",
        parameters: { type: "object", properties: {}, required: [] },
      },
      {
        name: "openweather",
        description: "Returns weather\nfor a city.",
        parameters: { type: "object", properties: {}, required: [] },
      },
    ]);
    assert.equal(
      prompt,
      [
        "Be brief.",
        "",
        "Tools you can call. Use each name exactly.",
        "- current_datetime: Returns the current date and time.",
        "- openweather: Returns weather for a city.",
        "Call a tool when it helps answer the user.",
        "",
        widgetPrompt(),
      ].join("\n"),
    );
  });

  it("lists a tool that has no description", () => {
    const prompt = buildAgentSystemPrompt("Be brief.", [
      { name: " current_datetime ", description: "  ", parameters: { type: "object", properties: {}, required: [] } },
    ]);
    assert.match(prompt, /^- current_datetime$/m);
    assert.doesNotMatch(prompt, /current_datetime:/);
  });

  it("names an app before the reply and offers that widget", () => {
    const prompt = buildAgentSystemPrompt(
      "Be brief.",
      [],
      null,
      "Apps named in this conversation.\n- @Invoice id: abc",
    );
    assert.match(prompt, /^Be brief\.\n\nApps named in this conversation\.\n- @Invoice id: abc\n\nYour final reply/);
    assert.match(prompt, /type "app"/);
  });

  it("leaves a named app out of a JSON reply", () => {
    const prompt = buildAgentSystemPrompt(
      "Be brief.",
      [],
      { type: "object", properties: { city: { type: "string" } } },
      "Apps named in this conversation.",
    );
    assert.doesNotMatch(prompt, /Apps named/);
    assert.doesNotMatch(prompt, /type "app"/);
  });

  it("includes the agent's tables before the reply", () => {
    const prompt = buildAgentSystemPrompt("Be brief.", [], null, "", undefined, "CREATE TABLE notes (id TEXT);");
    assert.match(prompt, /Private database on this agent/);
    assert.match(prompt, /CREATE TABLE notes \(id TEXT\);/);
    assert.match(prompt, /CREATE TABLE notes \(id TEXT\);\n\nYour final reply/);
  });

  it("tells the owner how to propose database calls for apps", () => {
    const prompt = buildAgentSystemPrompt("Be brief.", [], null, "", undefined, "", true, "widget", true);
    assert.match(prompt, /"type":"database"/);
    assert.match(prompt, /inputSchema and outputSchema are JSON Schema objects/);
    assert.match(prompt, /Do not write them as strings/);
    assert.match(prompt, /Use "number" for ids and counts, not "integer"/);
    assert.match(prompt, /"after_id":\{"type":"number"/);
    assert.match(prompt, /"inputSchema":\{"type":"object"/);
    assert.doesNotMatch(prompt, /"inputSchema":"\{/);
    assert.match(prompt, /Confirm saves the table and the calls/);
    assert.doesNotMatch(
      buildAgentSystemPrompt("Be brief.", [], null, "", undefined, "", true, "widget", false),
      /"type":"database"/,
    );
  });

  it("names the file repository when Artifacts is bound", () => {
    const prompt = buildAgentSystemPrompt("Be brief.", [], null, "", undefined, "", false, "widget", false, true);
    assert.match(prompt, /agent_files/);
    assert.match(prompt, /first file call creates the repository/);
    assert.doesNotMatch(buildAgentSystemPrompt("Be brief.", []), /agent_files/);
  });

  it("says when the agent has no tables and when the database could not be read", () => {
    assert.match(buildAgentSystemPrompt("Be brief.", [], null, "", undefined, ""), /This agent has no tables yet/);
    assert.match(
      buildAgentSystemPrompt("Be brief.", [], null, "", undefined, null),
      /The private database could not be read/,
    );
    assert.doesNotMatch(buildAgentSystemPrompt("Be brief.", []), /Private database/);
  });

  it("leaves selection and select out of a turn no person started", () => {
    const prompt = buildAgentSystemPrompt("Be brief.", [], null, "", ["text"], null, false);
    assert.match(prompt, /type "text"/);
    assert.doesNotMatch(prompt, /"selection"/);
    assert.doesNotMatch(prompt, /"select"/);
  });

  it("asks for JSON matching a free schema after the tools", () => {
    const schema = {
      type: "object",
      properties: {
        city_one: { type: "string", description: "First city" },
        items: { type: "array", items: { type: "number" } },
      },
    };
    const prompt = buildAgentSystemPrompt(
      "Compare the weather.",
      [
        {
          name: "openweather",
          description: "Returns weather for a city.",
          parameters: { type: "object", properties: {}, required: [] },
        },
      ],
      schema,
    );
    assert.match(prompt, /Call a tool when it helps answer the user\.\n\nYour final reply is one JSON value/);
    assert.match(prompt, /Match this JSON Schema/);
    assert.match(prompt, /"items"/);
    assert.doesNotMatch(prompt, /\{"type":"text"/);
  });

  it("asks for plain text on an MCP turn", () => {
    const prompt = buildAgentSystemPrompt("Be brief.", [], null, "", undefined, null, false, "text");
    assert.match(prompt, /Your final reply is plain text/);
    assert.doesNotMatch(prompt, /\{"type":"text"/);
    assert.doesNotMatch(prompt, /one JSON/);
  });
});
