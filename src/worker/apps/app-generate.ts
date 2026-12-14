import { fieldsFromSchema, agentCatalogLine } from "../../response-model.ts";
import { compileInterfaceSource } from "./app-compile";
import { interfaceFocus } from "./app-focus";
import {
  INTERFACE_MAX_TOKENS,
  interfaceChatReply,
  interfaceHasPage,
  interfaceInputSchema,
  interfaceSystemPrompt,
  type InterfacePromptCatalog,
} from "./app-source";
import { asksForEntityConfig, withEntityConfig } from "../chat/entity-config";
import { loadAppEntityConfig } from "../chat/entity-config-load";
import { completeText } from "../llm/llm-complete";
import { resolveStoredAppModel } from "../llm/llm-config";
import type { ToolPlugin } from "../../tools/types.ts";
import type { FocusAgent } from "./app-focus";

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;
const MAX_CATALOG = 40;

type InterfacePage = {
  source: string;
  compiled: string;
  html: string;
  css: string;
  js: string;
  inputSchema: string;
};

type RevisedPage = {
  source: string;
  compiled: string;
  reply: string;
  provider: string;
  model: string;
  changed: boolean;
  inputSchema: string;
};

export async function reviseApp(
  env: Env,
  ownerId: string,
  appId: string,
  history: { role: "user" | "assistant"; content: string }[],
  current: InterfacePage | null,
  signal?: AbortSignal,
): Promise<RevisedPage | { error: string }> {
  const model = await resolveStoredAppModel(env);
  if (!model.model.trim()) return { error: "Add a model in Settings." };
  const focus = await interfaceFocus(env, ownerId, appId);
  if (!focus) return { error: "App not found." };
  const catalog = promptCatalog(focus.tools, focus.agents, focus.workflows);
  const latestUser = [...history].reverse().find((message) => message.role === "user")?.content ?? "";
  const config = asksForEntityConfig(latestUser) ? await loadAppEntityConfig(env, ownerId, appId) : null;
  const system = withEntityConfig(
    [interfaceSystemPrompt(catalog), pagePrompt(current)].filter((part) => part.trim()).join("\n\n"),
    config,
  );
  let text = "";
  try {
    text = await completeText(
      env,
      [
        { role: "system", content: system },
        ...history.slice(-MAX_HISTORY).map((message) => ({
          role: message.role,
          content: message.content.slice(0, MAX_CONTENT),
        })),
      ],
      model,
      {
        maxTokens: INTERFACE_MAX_TOKENS,
        signal,
        spend: { consumerKind: "build", consumerId: appId, personId: ownerId, trigger: "build" },
      },
    );
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The app could not be generated." };
  }
  const turned = interfaceChatReply(text);
  const modelRef = { provider: model.provider, model: model.model };
  if (!turned.source) {
    if (current && interfaceHasPage(current)) {
      const resolved = interfaceInputSchema(current.inputSchema, turned.input);
      if ("error" in resolved) {
        const reason = [turned.reply, resolved.error, "The previous page was kept."].filter(Boolean).join(" ");
        return keptPage(current, reason, modelRef);
      }
      if (resolved.changed || turned.reply) {
        return {
          source: current.source,
          compiled: current.compiled,
          reply: turned.reply || (resolved.schema ? "Updated the input model." : "Removed the input model."),
          provider: modelRef.provider,
          model: modelRef.model,
          changed: resolved.changed,
          inputSchema: resolved.schema,
        };
      }
    }
    if (turned.reply && !turned.input) {
      return {
        source: "",
        compiled: "",
        reply: turned.reply,
        provider: modelRef.provider,
        model: modelRef.model,
        changed: false,
        inputSchema: current?.inputSchema ?? "",
      };
    }
    if (turned.input && "error" in turned.input) return { error: turned.input.error };
    return { error: "The model did not return an app." };
  }
  const compiled = compileInterfaceSource(turned.source);
  if ("error" in compiled) {
    if (current && interfaceHasPage(current)) {
      const reason = [turned.reply, compiled.error, "The previous page was kept."].filter(Boolean).join(" ");
      return keptPage(current, reason, modelRef);
    }
    return compiled;
  }
  const resolved = interfaceInputSchema(current?.inputSchema ?? "", turned.input);
  if ("error" in resolved) {
    if (current && interfaceHasPage(current)) {
      const reason = [turned.reply, resolved.error, "The previous page was kept."].filter(Boolean).join(" ");
      return keptPage(current, reason, modelRef);
    }
    return { error: resolved.error };
  }
  return {
    source: turned.source,
    compiled: compiled.compiled,
    reply: turned.reply,
    provider: modelRef.provider,
    model: modelRef.model,
    changed: turned.source !== (current?.source ?? "") || resolved.changed,
    inputSchema: resolved.schema,
  };
}

function keptPage(
  current: InterfacePage,
  reply: string,
  model: { provider: string; model: string },
): RevisedPage {
  return {
    source: current.source,
    compiled: current.compiled,
    reply,
    provider: model.provider,
    model: model.model,
    changed: false,
    inputSchema: current.inputSchema,
  };
}

function promptCatalog(
  tools: ToolPlugin[],
  agents: FocusAgent[],
  workflows: { id: string; name: string }[] = [],
): InterfacePromptCatalog {
  const lines = tools.map((plugin) =>
    toolCatalogLine(plugin.key, plugin.name, plugin.description, plugin.parameters.properties),
  );
  const catalog: InterfacePromptCatalog = {
    tools: lines.slice(0, MAX_CATALOG),
    agents: agents.slice(0, MAX_CATALOG).map((agent) =>
      agentCatalogLine({
        id: agent.id,
        name: agent.name,
        plainLanguage: agent.plainLanguage,
        apiResponseSchema: agent.apiResponseSchema,
        dbCalls: agent.dbCalls,
        fileCalls: agent.fileCalls,
      }),
    ),
    workflows: workflows.slice(0, MAX_CATALOG).map((workflow) => `${workflow.id} (${workflow.name})`),
  };
  if (lines.length > MAX_CATALOG) catalog.tools.push("More tools are selected for this app. Call them by key.");
  if (agents.length > MAX_CATALOG) catalog.agents.push("More agents are selected for this app. Call them by id.");
  return catalog;
}

function toolCatalogLine(
  key: string,
  name: string,
  description: string,
  properties: Record<string, unknown>,
): string {
  const text = description.replace(/\s+/g, " ").trim().slice(0, 240);
  const inputs = Object.keys(properties).slice(0, 12);
  return `${key} (${name}): ${text}${inputs.length ? ` Inputs: ${inputs.join(", ")}.` : ""}`;
}

function pagePrompt(current: InterfacePage | null): string {
  let page = "There is no page yet. Write the first one.";
  if (current?.source) {
    page = [
      "The current component source follows. Change only what the person asks for, and return the whole source.",
      "When the message includes the source of a selected part of the page, change that source and keep the rest of this source.",
      "```tsx",
      current.source,
      "```",
    ].join("\n");
  } else if (current && (current.html || current.css || current.js)) {
    page = [
      "The current page is HTML. Rewrite it as the React component and keep what the person does not ask to change.",
      "```html",
      current.html,
      "```",
      "```css",
      current.css,
      "```",
      "```js",
      current.js,
      "```",
    ].join("\n");
  }
  return [page, inputModelPrompt(current?.inputSchema ?? "")].join("\n\n");
}

function inputModelPrompt(schema: string): string {
  const fields = fieldsFromSchema(schema);
  if (fields.length === 0) return "This app has no input model.";
  const listed = fields
    .map((field) => {
      const description = field.description.trim();
      return description ? `${field.name} (${field.type}): ${description}` : `${field.name} (${field.type})`;
    })
    .join(". ");
  return `The current input model is ${listed}.`;
}
