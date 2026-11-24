import type { CodeApp } from "../../apps/read.ts";
import { schemaText } from "../../response-model.ts";
import { compileInterfaceSource } from "./app-compile.ts";
import type { AppRecord } from "./apps-db.ts";

export function codeAppRecord(app: CodeApp): AppRecord | { error: string } {
  const compiled = compileInterfaceSource(app.source);
  if ("error" in compiled) return compiled;
  return {
    id: app.id,
    name: app.name,
    prompt: "",
    html: "",
    css: "",
    js: "",
    source: app.source,
    compiled: compiled.compiled,
    inputSchema: schemaText(app.input),
    provider: "",
    model: "",
    headVersionId: null,
    publicId: null,
    editingLocked: false,
    createdAt: "",
    updatedAt: app.id,
    folder: "",
    starred: false,
  };
}
