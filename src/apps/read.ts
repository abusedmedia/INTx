import { readResponseModel, type ResponseField } from "../response-model.ts";
import { MAX_INTERFACE_PART, normalizeInterfaceName } from "../worker/interfaces/interface-source.ts";
import { isCodeAppId } from "./id.ts";

const MAX_DESCRIPTION = 200;

export type CodeApp = {
  id: string;
  name: string;
  description: string;
  source: string;
  input: ResponseField[];
};

export function readCodeApp(value: unknown): CodeApp | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !isCodeAppId(record.id)) return null;
  if (typeof record.name !== "string") return null;
  const named = normalizeInterfaceName(record.name);
  if ("error" in named) return null;
  if (typeof record.description !== "string") return null;
  const description = record.description.trim();
  if (description.length > MAX_DESCRIPTION) return null;
  if (typeof record.source !== "string" || record.source.length < 1 || record.source.length > MAX_INTERFACE_PART) {
    return null;
  }
  const input = record.input === undefined ? { fields: [] as ResponseField[] } : readResponseModel(record.input);
  if ("error" in input) return null;
  return {
    id: record.id,
    name: named.name,
    description,
    source: record.source,
    input: input.fields,
  };
}
