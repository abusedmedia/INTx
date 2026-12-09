import { readConnectModel, type ConnectModel } from "./model.ts";
import type { ChatWidgetSpec } from "../text/widget.ts";

export const CONNECT_WIDGET = "connect";

export const connectWidget: ChatWidgetSpec = {
  type: CONNECT_WIDGET,
  label: "Connect",
  instruction:
    'type "connect". content is {"toolKey":"the tool id","label":"Connect Gmail"}. Use it when a tool on this agent returned a connection result and this person should connect their own account. toolKey is that tool id. label is at most 80 characters. The chat renders a button. The button starts the sign-in and returns to this chat. Do not invent a tool id.',
  acceptContent(value: unknown): ConnectModel | null {
    return readConnectModel(value);
  },
};
