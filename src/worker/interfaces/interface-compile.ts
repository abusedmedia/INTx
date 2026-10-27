// sucrase compiles the component in the Worker. The frame has no bundler of its own.
import { transform } from "sucrase";
import { DATES_EXPORTS, MANTINE_EXPORTS, REACT_EXPORTS } from "./interface-runtime-exports.ts";
import { MAX_INTERFACE_PART } from "./interface-source.ts";

const IDENT = "[A-Za-z_$][\\w$]*";
// Date components share the Mantine global, so a core import can name them too.
const FRAME_MANTINE = new Set([...MANTINE_EXPORTS, ...DATES_EXPORTS]);

export function compileInterfaceSource(source: string): { compiled: string } | { error: string } {
  if (source.length > MAX_INTERFACE_PART) return { error: "The app is too large." };
  if (/__INTX_INTERFACE__|__INTX_MOUNT__|__INTX_THEME__|__INTX_INPUT__/.test(source)) {
    return { error: "Return the component source. Compiled code cannot be revised." };
  }
  const stripped = stripImports(source);
  if ("error" in stripped) return stripped;
  const unavailable = unavailableExport(stripped);
  if (unavailable) return { error: unavailable };
  if (!new RegExp(`function\\s+Interface\\s*\\(`).test(stripped.code)) {
    return { error: "Export a default function named Interface." };
  }
  let code = stripped.code.replace(/export\s+default\s+function\s+Interface\b/, "function Interface");
  code = code.replace(/export\s+default\s+Interface\b\s*;?/, "");
  if (/\bimport\s*\(/.test(code)) return { error: "Dynamic import is not available." };
  if (/\bimport\s*\./.test(code)) return { error: "That import is not available." };
  if (/^\s*import\s/m.test(code)) return { error: "An import could not be read." };
  if (/^\s*export\b/m.test(code)) return { error: "Only the default export of Interface is available." };
  let js = "";
  try {
    js = transform(code, { transforms: ["typescript", "jsx"], jsxRuntime: "classic", production: true }).code;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The app could not be compiled.";
    return { error: `The app could not be compiled. ${message}`.slice(0, 500) };
  }
  const compiled = [
    "try {",
    "globalThis.__INTX_INTERFACE__ = (function (React, Mantine) {",
    ...stripped.prelude,
    js,
    "return Interface;",
    "})(globalThis.React, globalThis.Mantine);",
    "globalThis.__INTX_MOUNT__();",
    "} catch (error) {",
    "const root = document.getElementById('root');",
    "if (root) root.textContent = error && error.message ? error.message : 'The app could not start.';",
    "}",
  ].join("\n");
  if (compiled.length > MAX_INTERFACE_PART) return { error: "The compiled app is too large." };
  return { compiled };
}

type Stripped = {
  code: string;
  prelude: string[];
  react: string[];
  mantine: string[];
  dates: string[];
  reactNamespaces: string[];
  mantineNamespaces: string[];
  datesNamespaces: string[];
};

function stripImports(source: string): Stripped | { error: string } {
  const lines = source.split("\n");
  const kept: string[] = [];
  const prelude: string[] = [];
  const seen = new Set<string>();
  const stripped: Stripped = {
    code: "",
    prelude,
    react: [],
    mantine: [],
    dates: [],
    reactNamespaces: [],
    mantineNamespaces: [],
    datesNamespaces: [],
  };
  for (let i = 0; i < lines.length; ) {
    if (!/^\s*import\s/.test(lines[i] ?? "")) {
      kept.push(lines[i] ?? "");
      i += 1;
      continue;
    }
    let block = lines[i] ?? "";
    while (!/\bfrom\s+['"]/.test(block) && !/^\s*import\s+['"]/.test(block) && i + 1 < lines.length) {
      i += 1;
      block += `\n${lines[i] ?? ""}`;
    }
    const taken = takeImport(block.trim());
    if ("error" in taken) return taken;
    for (const line of taken.prelude) {
      if (seen.has(line)) continue;
      seen.add(line);
      prelude.push(line);
    }
    if (taken.from === "react") {
      stripped.react.push(...taken.names);
      if (taken.namespace) stripped.reactNamespaces.push(taken.namespace);
    } else if (taken.from === "@mantine/dates") {
      stripped.dates.push(...taken.names);
      if (taken.namespace) stripped.datesNamespaces.push(taken.namespace);
    } else {
      stripped.mantine.push(...taken.names);
      if (taken.namespace) stripped.mantineNamespaces.push(taken.namespace);
    }
    i += 1;
  }
  stripped.code = kept.join("\n");
  return stripped;
}

type ImportParts = {
  prelude: string[];
  names: string[];
  namespace: string | null;
  from: "react" | "@mantine/core" | "@mantine/dates";
};

function takeImport(block: string): ImportParts | { error: string } {
  const side = /^import\s+['"]([^'"]+)['"]\s*;?\s*(?:\/\/.*)?$/.exec(block);
  if (side) {
    const spec = side[1] ?? "";
    if (!allowed(spec)) return { error: `Import ${spec} is not available.` };
    return { prelude: [], names: [], namespace: null, from: packageName(spec) };
  }
  const match = /^import\s+(?:type\s+)?([\s\S]+?)\s+from\s+['"]([^'"]+)['"]\s*;?\s*(?:\/\/.*)?$/.exec(block);
  if (!match) return { error: "An import could not be read." };
  const spec = match[2] ?? "";
  if (!allowed(spec)) return { error: `Import ${spec} is not available.` };
  const from = packageName(spec);
  if (/^import\s+type\s/.test(block)) return { prelude: [], names: [], namespace: null, from };
  const clause = readClause(match[1] ?? "", from === "react" ? "React" : "Mantine");
  if ("error" in clause) return clause;
  return { ...clause, from };
}

function allowed(spec: string): boolean {
  return spec === "react" || spec === "@mantine/core" || spec === "@mantine/dates";
}

function packageName(spec: string): "react" | "@mantine/core" | "@mantine/dates" {
  if (spec === "react") return "react";
  if (spec === "@mantine/dates") return "@mantine/dates";
  return "@mantine/core";
}

function readClause(
  clause: string,
  root: "React" | "Mantine",
): { prelude: string[]; names: string[]; namespace: string | null } | { error: string } {
  const text = clause.trim();
  const star = new RegExp(`^\\*\\s+as\\s+(${IDENT})$`).exec(text);
  if (star) {
    const name = star[1] ?? "";
    return {
      prelude: name === root ? [] : [`const ${name} = ${root};`],
      names: [],
      namespace: name,
    };
  }
  let rest = text;
  const prelude: string[] = [];
  const names: string[] = [];
  if (!rest.startsWith("{")) {
    const def = new RegExp(`^(${IDENT})\\s*(?:,\\s*)?`).exec(rest);
    if (!def) return { error: "An import could not be read." };
    const name = def[1] ?? "";
    if (name !== root) prelude.push(`const ${name} = ${root};`);
    rest = rest.slice(def[0].length).trim();
  }
  if (!rest) return { prelude, names, namespace: null };
  if (!rest.startsWith("{") || !rest.endsWith("}")) return { error: "An import could not be read." };
  const inner = rest.slice(1, -1).trim();
  if (!inner) return { prelude, names, namespace: null };
  const fields: string[] = [];
  for (const part of inner.split(",")) {
    const piece = part.trim();
    if (!piece || piece.startsWith("type ")) continue;
    const alias = new RegExp(`^(${IDENT})(?:\\s+as\\s+(${IDENT}))?$`).exec(piece);
    if (!alias) return { error: "An import could not be read." };
    names.push(alias[1] ?? "");
    fields.push(alias[2] ? `${alias[1]}: ${alias[2]}` : (alias[1] ?? ""));
  }
  if (fields.length) prelude.push(`const { ${fields.join(", ")} } = ${root};`);
  return { prelude, names, namespace: null };
}

function unavailableExport(stripped: Stripped): string | null {
  return (
    missing(stripped.react, REACT_EXPORTS, "react") ||
    missing(stripped.mantine, FRAME_MANTINE, "@mantine/core") ||
    missing(stripped.dates, DATES_EXPORTS, "@mantine/dates") ||
    missing(memberNames(stripped.code, stripped.reactNamespaces), REACT_EXPORTS, "react") ||
    missing(memberNames(stripped.code, stripped.mantineNamespaces), FRAME_MANTINE, "@mantine/core") ||
    missing(memberNames(stripped.code, stripped.datesNamespaces), DATES_EXPORTS, "@mantine/dates")
  );
}

function memberNames(code: string, namespaces: string[]): string[] {
  const found: string[] = [];
  for (const local of namespaces) {
    const re = new RegExp(`\\b${local}\\.([A-Za-z_$][\\w$]*)`, "g");
    for (const match of code.matchAll(re)) {
      if (match[1]) found.push(match[1]);
    }
  }
  return found;
}

function missing(names: string[], known: ReadonlySet<string>, from: string): string | null {
  const absent = [...new Set(names)].filter((name) => name && !known.has(name));
  if (!absent.length) return null;
  const listed = absent.slice(0, 8).join(", ");
  return absent.length === 1 ? `${listed} is not available from ${from}.` : `${listed} are not available from ${from}.`;
}
