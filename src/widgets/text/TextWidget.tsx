import { Anchor } from "@mantine/core";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const components: Components = {
  a: ({ href, children }) =>
    href ? (
      <Anchor href={href} target="_blank" rel="noreferrer">
        {children}
      </Anchor>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
  table: ({ children }) => (
    <div className="intx-widget-table">
      <table>{children}</table>
    </div>
  ),
};

function safeUrl(url: string): string {
  return /^(https?:|mailto:)/i.test(url) ? url : "";
}

export function TextWidget({ content }: { content: string }) {
  return (
    <div className="intx-widget-text">
      <Markdown components={components} remarkPlugins={[remarkGfm]} urlTransform={safeUrl}>
        {content}
      </Markdown>
    </div>
  );
}
