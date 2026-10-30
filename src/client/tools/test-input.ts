export type TestProperty = {
  type: string;
  description?: string;
  enum?: readonly string[];
};

export type TestParameters = {
  type: string;
  properties: Record<string, TestProperty>;
  required: string[];
};

export function argsFromTestInput(
  parameters: TestParameters,
  text: Record<string, string>,
  flags: Record<string, boolean>,
): { args: Record<string, unknown> } | { error: string } {
  const args: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(parameters.properties)) {
    const required = parameters.required.includes(name);
    if (property.type === "boolean") {
      args[name] = flags[name] === true;
      continue;
    }
    const raw = (text[name] ?? "").trim();
    if (property.enum && property.enum.length > 0) {
      const choice = property.enum.includes(raw) ? raw : "";
      if (!choice) {
        if (required) args[name] = property.enum[0];
        continue;
      }
      args[name] = choice;
      continue;
    }
    if (!raw) {
      if (required) return { error: `Enter ${name}.` };
      continue;
    }
    if (property.type === "number") {
      const value = Number(raw);
      if (!Number.isFinite(value)) return { error: `Enter a number for ${name}.` };
      args[name] = value;
      continue;
    }
    if (property.type === "array" || property.type === "object") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return { error: `Enter JSON for ${name}.` };
      }
      if (property.type === "array" && !Array.isArray(parsed)) return { error: `Enter a list for ${name}.` };
      if (property.type === "object" && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) {
        return { error: `Enter an object for ${name}.` };
      }
      args[name] = parsed;
      continue;
    }
    args[name] = raw;
  }
  return { args };
}

export function prettyTestOutput(output: string): string {
  try {
    return JSON.stringify(JSON.parse(output), null, 2);
  } catch {
    return output;
  }
}
