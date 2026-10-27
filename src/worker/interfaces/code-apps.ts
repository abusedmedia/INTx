import type { CodeApp } from "../../apps/read.ts";
import { schemaText } from "../../response-model.ts";
import { compileInterfaceSource } from "./interface-compile.ts";
import type { InterfaceRecord } from "./interfaces-db.ts";

export function codeAppRecord(app: CodeApp): InterfaceRecord | { error: string } {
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
    createdAt: "",
    updatedAt: app.id,
  };
}
