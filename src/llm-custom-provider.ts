import { isLlmProviderId } from "./llm-providers.ts";

export const MAX_CUSTOM_PROVIDERS = 32;
const PROVIDER_ID = /^[a-z][a-z0-9_]{0,39}$/;
const SECRET_NAME = /^LLM_[A-Z][A-Z0-9_]{0,47}$/;

export function isCustomProviderId(value: string): boolean {
  return PROVIDER_ID.test(value) && !isLlmProviderId(value);
}

export function normalizeProviderName(value: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = value.trim();
  if (!name) return { ok: false, error: "Name the provider." };
  if (name.length > 80) return { ok: false, error: "Name the provider in 80 characters or fewer." };
  return { ok: true, name };
}

/** https origin and path. Credentials, query, and fragment stay off. */
export function normalizeProviderBaseUrl(value: string): { ok: true; url: string } | { ok: false; error: string } {
  const raw = value.trim();
  if (!raw) return { ok: false, error: "Enter the base URL." };
  if (raw.length > 200) return { ok: false, error: "Keep the base URL within 200 characters." };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "Enter an https base URL." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "Enter an https base URL." };
  if (url.username || url.password) return { ok: false, error: "Leave credentials out of the base URL." };
  if (url.search || url.hash) return { ok: false, error: "Leave the query and fragment off the base URL." };
  const path = url.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${url.origin}${path === "/" ? "" : path}` };
}

export function normalizeProviderSecretName(
  value: string,
): { ok: true; secretName: string } | { ok: false; error: string } {
  const secretName = value.trim();
  if (!SECRET_NAME.test(secretName)) {
    return { ok: false, error: "Name the Worker secret LLM_ followed by letters, digits, and underscores." };
  }
  return { ok: true, secretName };
}

/** Reads one LLM_ Worker secret. Other env names are refused. */
export function workerSecretValue(env: object, name: string): string | null {
  if (!SECRET_NAME.test(name)) return null;
  const raw = (env as Record<string, unknown>)[name];
  const value = typeof raw === "string" ? raw.trim() : "";
  return value || null;
}

export function allocateProviderId(name: string, used: readonly string[]): string | null {
  const taken = new Set(used);
  let base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  if (!/^[a-z]/.test(base)) base = `p_${base}`.replace(/^p_$/, "p").slice(0, 32);
  if (!base || base === "p") base = "provider";
  if (isLlmProviderId(base)) base = `p_${base}`.slice(0, 32);
  for (let n = 1; n < 100; n += 1) {
    const suffix = n === 1 ? "" : `_${n}`;
    const id = `${base.slice(0, 40 - suffix.length)}${suffix}`;
    if (isCustomProviderId(id) && !taken.has(id)) return id;
  }
  return null;
}

export function uniqueProviderName(existing: readonly string[], base: string): string {
  const lower = new Set(existing.map((name) => name.toLowerCase()));
  const trimmed = base.trim();
  if (!lower.has(trimmed.toLowerCase())) return trimmed;
  for (let n = 2; n < 100; n += 1) {
    const suffix = n === 2 ? " copy" : ` copy ${n}`;
    const candidate = `${trimmed.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return `${trimmed.slice(0, 70)} copy`;
}
