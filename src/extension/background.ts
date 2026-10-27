import { EXTENSION_SESSION, SESSION_COOKIE } from "./origin.ts";

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.cookies.onChanged.addListener((change) => {
  if (change.cookie.name !== SESSION_COOKIE) return;
  void chrome.runtime.sendMessage({ type: EXTENSION_SESSION }).catch(() => {});
});
