import { readWorkflowDefinition, type WorkflowDefinition, type WorkflowStepDef } from "./steps.ts";

export type WorkflowSaveCurrent = {
  name: string;
  description: string;
  inputSchema: string;
  steps: WorkflowStepDef[];
  outputMap: string;
  enabled: boolean;
};

export function workflowSavePlan(
  current: WorkflowSaveCurrent | null,
  args: Record<string, unknown>,
): { definition: WorkflowDefinition; enabled?: boolean; stepsSent: boolean } | { error: string } {
  const creating = current === null;
  if (args.name !== undefined && typeof args.name !== "string") return { error: "Name the workflow." };
  if (creating && (typeof args.name !== "string" || !args.name.trim())) return { error: "Name the workflow." };
  if (args.description !== undefined && typeof args.description !== "string") {
    return { error: "Keep the description as text." };
  }
  if (args.steps !== undefined && !Array.isArray(args.steps)) return { error: "Send the steps as a list." };
  if (args.enabled !== undefined && typeof args.enabled !== "boolean") {
    return { error: "Enabled must be on or off." };
  }
  const inputSchema = jsonTextField(args.inputSchema, "The input schema");
  if (isFieldError(inputSchema)) return inputSchema;
  const outputMap = jsonTextField(args.outputMap, "The output mapping");
  if (isFieldError(outputMap)) return outputMap;
  const name = typeof args.name === "string" ? args.name : current?.name;
  if (!name) return { error: "Name the workflow." };
  const definition = readWorkflowDefinition({
    name,
    description: args.description === undefined ? (current?.description ?? "") : args.description,
    inputSchema: inputSchema === undefined ? (current?.inputSchema ?? "{}") : inputSchema,
    steps: args.steps === undefined ? (current?.steps ?? []) : args.steps,
    outputMap: outputMap === undefined ? (current?.outputMap ?? "") : outputMap,
  });
  if ("error" in definition) return definition;
  return {
    definition,
    ...(args.enabled === undefined ? {} : { enabled: args.enabled }),
    stepsSent: args.steps !== undefined,
  };
}

function jsonTextField(value: unknown, label: string): string | undefined | { error: string } {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  if (value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return { error: `${label} must be JSON.` };
  }
}

function isFieldError(value: string | undefined | { error: string }): value is { error: string } {
  return Boolean(value) && typeof value === "object" && "error" in value;
}
