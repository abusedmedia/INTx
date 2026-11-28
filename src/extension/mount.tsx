import { installDeploymentFetch } from "./fetch.ts";
import { cookieMatchesHost, EXTENSION_SESSION, SESSION_COOKIE } from "./origin.ts";
import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import { App } from "../client/App";
import { enableExtensionContext } from "../client/extension-context";
import { ExtensionProvider } from "../client/extension";
import { ShellNavProvider } from "../client/shell/ShellNavProvider";
import { AccentProvider } from "../client/theme/AccentProvider";
import "@mantine/core/styles.css";
import "../client/shell/shell.css";

function readSession(origin: string): Promise<string | null> {
  return chrome.cookies.get({ url: `${origin}/`, name: SESSION_COOKIE }).then((cookie) => cookie?.value ?? null);
}

export function mountClient(root: Root, origin: string): void {
  enableExtensionContext();
  document.documentElement.dataset.intxContext = "extension";
  installDeploymentFetch(origin, () => readSession(origin));
  const notify = () => window.dispatchEvent(new Event(EXTENSION_SESSION));
  chrome.cookies.onChanged.addListener((change) => {
    if (change.cookie.name !== SESSION_COOKIE) return;
    if (!cookieMatchesHost(change.cookie.domain, origin)) return;
    notify();
  });
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === EXTENSION_SESSION) notify();
  });
  window.addEventListener("focus", notify);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") notify();
  });
  const open = (path: string) => {
    void chrome.tabs.create({ url: new URL(path, origin).href });
  };
  root.render(
    <StrictMode>
      <ExtensionProvider origin={origin} open={open}>
        <AccentProvider>
          <ShellNavProvider>
            <App />
          </ShellNavProvider>
        </AccentProvider>
      </ExtensionProvider>
    </StrictMode>,
  );
}
