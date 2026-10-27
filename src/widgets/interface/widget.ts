import { isCodeAppId } from "../../apps/id.ts";
import type { ChatWidgetSpec } from "../text/widget.ts";

export const INTERFACE_WIDGET = "app";

/** Replies saved before the section was named Apps. */
export const LEGACY_INTERFACE_WIDGET = "interface";

const INTERFACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const interfaceWidget: ChatWidgetSpec = {
  type: INTERFACE_WIDGET,
  label: "App",
  when: "named" as const,
  instruction:
    'type "app". content is the id of an app named in this conversation. Use it when showing that page is the answer.',
  acceptContent(value: unknown): string | null {
    if (typeof value !== "string") return null;
    if (INTERFACE_ID.test(value)) return value.toLowerCase();
    if (isCodeAppId(value)) return value;
    return null;
  },
};
