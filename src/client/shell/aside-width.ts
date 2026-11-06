export const ASIDE_WIDTH_KEY = "intx-aside-width";
export const DEFAULT_ASIDE_WIDTH = 380;
export const MIN_ASIDE_WIDTH = 280;
export const MIN_BODY_WIDTH = 320;
export const ASIDE_HANDLE_WIDTH = 16;

let preferredWidth: number | null = null;
const listeners = new Set<() => void>();

function readStoredAsideWidth(): number {
  try {
    return parseAsideWidth(window.localStorage.getItem(ASIDE_WIDTH_KEY));
  } catch {
    return DEFAULT_ASIDE_WIDTH;
  }
}

function writeStoredAsideWidth(width: number) {
  try {
    window.localStorage.setItem(ASIDE_WIDTH_KEY, String(width));
  } catch {
    /* ignore quota / private mode */
  }
}

function ensurePreferred(): number {
  if (preferredWidth == null) {
    preferredWidth = typeof window === "undefined" ? DEFAULT_ASIDE_WIDTH : readStoredAsideWidth();
  }
  return preferredWidth;
}

/** Round and fall back when the stored value is missing or not a finite number. */
export function parseAsideWidth(raw: string | null): number {
  if (raw == null || raw.trim() === "") return DEFAULT_ASIDE_WIDTH;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_ASIDE_WIDTH;
  return Math.round(value);
}

/**
 * Keep the aside between its minimum and the space left after the body minimum
 * and the resize handle. When the workspace is too narrow for both minima, the
 * body minimum wins and the aside may shrink below MIN_ASIDE_WIDTH.
 */
export function clampAsideWidth(width: number, workspaceWidth: number, handleWidth = ASIDE_HANDLE_WIDTH): number {
  if (!(workspaceWidth > 0)) return Math.max(MIN_ASIDE_WIDTH, Math.round(width));
  const max = Math.max(0, Math.floor(workspaceWidth - MIN_BODY_WIDTH - handleWidth));
  const min = Math.min(MIN_ASIDE_WIDTH, max);
  return Math.min(max, Math.max(min, Math.round(width)));
}

export function getAsideWidth(): number {
  return ensurePreferred();
}

export function setAsideWidth(width: number): void {
  const next = Math.round(width);
  if (next === ensurePreferred()) return;
  preferredWidth = next;
  if (typeof window !== "undefined") writeStoredAsideWidth(next);
  for (const listener of listeners) listener();
}

export function subscribeAsideWidth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
