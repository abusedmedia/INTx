export const CODE_SECRET_PREFIX = "TOOL_";

export type ToolProperty = {
  type: string;
  description?: string;
  enum?: readonly string[];
};

export type ToolParameters = {
  type: "object";
  properties: Record<string, ToolProperty>;
  required: string[];
};

export type ToolHeader = {
  name: string;
  value: string;
};

export type ToolSecret = {
  name: string;
  header: string;
  scheme: string;
};

export type ToolSettingValue = string | ToolHeader[] | ToolSecret[];

export type ToolSettingChoice = {
  type: "choice";
  key: string;
  label: string;
  description: string;
  choices: readonly string[];
};

export type ToolSettingText = {
  type: "string" | "text";
  key: string;
  label: string;
  description: string;
  maxLength: number;
  optional?: boolean;
  default?: string;
};

export type ToolSettingSecret = {
  type: "secret";
  key: string;
  label: string;
  description: string;
  prefix: string;
  optional?: boolean;
  default?: string;
};

export type ToolSettingSecrets = {
  type: "secrets";
  key: string;
  label: string;
  description: string;
  prefix: string;
};

export type ToolSettingHeaders = {
  type: "headers";
  key: string;
  label: string;
  description: string;
};

export type ToolSettingUrl = {
  type: "url";
  key: string;
  label: string;
  description: string;
  optional?: boolean;
};

export type ToolSetting = ToolSettingChoice | ToolSettingText | ToolSettingSecret | ToolSettingSecrets | ToolSettingHeaders | ToolSettingUrl;

export type ToolSettingsMode = "save" | "enable";

/** Person who started the call, when there is one. Never taken from tool args. */
export type ToolCallContext = {
  userId: string;
};

export type ToolPlugin = {
  key: string;
  name: string;
  description: string;
  parameters: ToolParameters;
  code: string;
  /** Built in. It is not created, and its settings are read only. */
  private?: boolean;
  /** When set, agents call saved instances. This folder is the shared code. */
  settings?: readonly ToolSetting[];
  acceptSettings?: (
    values: Record<string, ToolSettingValue>,
    mode: ToolSettingsMode,
  ) => { values: Record<string, ToolSettingValue> } | { error: string };
  parametersFor?: (values: Record<string, ToolSettingValue>) => ToolParameters;
  run: (
    args: Record<string, unknown>,
    env: Env,
    values?: Record<string, ToolSettingValue>,
    context?: ToolCallContext,
  ) => string | Promise<string>;
};
