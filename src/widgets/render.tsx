import type { ReactNode } from "react";
import { TextWidget } from "./text/TextWidget";
import type { WidgetReply } from "./registry";

const renderers: Record<string, (content: unknown) => ReactNode> = {
  text(content) {
    return <TextWidget content={typeof content === "string" ? content : ""} />;
  },
};

export function renderChatWidget(reply: WidgetReply): ReactNode | null {
  const render = renderers[reply.type];
  if (!render) return null;
  return render(reply.content);
}
