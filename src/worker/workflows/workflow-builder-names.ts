export const WORKFLOW_BUILDER_MCP_NAMES = [
  "workflows_guide",
  "workflows_list",
  "workflow_read",
  "workflow_save",
] as const;

export type WorkflowBuilderMcpName = (typeof WORKFLOW_BUILDER_MCP_NAMES)[number];

export function isWorkflowBuilderMcpName(name: string): name is WorkflowBuilderMcpName {
  return (WORKFLOW_BUILDER_MCP_NAMES as readonly string[]).includes(name);
}

export function workflowsGuideText(): string {
  return [
    "You write an INTx workflow. A workflow runs enabled tools and database calls in order. It does not call a model.",
    "Order: workflows_guide, workflows_list, workflow_read for one workflow, workflow_save to create or update.",
    "workflows_list returns workflows this account owns, plus the tools and databaseCalls a step may use.",
    "workflow_read returns one owned workflow and those same lists. workflow_save creates when workflowId is omitted and updates when it is set. Omitted fields stay as they are on an update. Sending steps replaces the whole list.",
    "Listing needs the Workflows section. Creating and editing need Editing on Workflows.",
    "A step is a tool, a database call, or a for each. At most 20 steps. A step id is optional. When you set one, use s_ and 8 hex characters, and keep it so later steps can reference it.",
    "Tool step: name, toolKey from tools, args object, retries (integer 0 to 5, default 1).",
    "Database step: name, agentId, callName from databaseCalls, args object, retries. callName is empty when that agent has one unnamed call. Do not set toolKey on a database step.",
    "For each: name, foreachItems, foreachSteps. foreachItems is a template that resolves to an array, such as {{input.rows}} or {{steps.s_abcd1234}}. foreachSteps holds 1 to 8 tool or database steps. For each cannot nest another for each. At most 40 items.",
    "Templates: {{input.path}}, {{steps.stepId.path}}, and inside for each {{item}}, {{item.path}}, and {{index}}. A string that is only a reference keeps the value's type.",
    "inputSchema is a JSON object schema (type object) or that schema as text. outputMap is a JSON object of templates, that object as text, or an empty string to return the last step. An empty step list with an empty outputMap returns the input.",
    "Each tool must be enabled. Each database call must be enabled on an agent this account owns. A new workflow starts enabled unless enabled is false.",
    "Running a workflow is separate. Turn its MCP trigger on, then call the tool named for that workflow. workflow_save does not run it.",
  ].join("\n");
}
