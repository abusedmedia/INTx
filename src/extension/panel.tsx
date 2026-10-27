import { createRoot } from "react-dom/client";
import { loadGrantedOrigin } from "./storage.ts";
import "./setup.css";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Missing #root");
const root = createRoot(rootEl);

const origin = await loadGrantedOrigin();
if (!origin) {
  root.render(<Setup />);
} else {
  const { mountClient } = await import("./mount.tsx");
  mountClient(root, origin);
}

function Setup() {
  return (
    <main className="intx-ext-setup">
      <p className="intx-ext-mark">INTx</p>
      <h1>Set the deployment address</h1>
      <p>Extension options names the INTx this panel opens, and allows the extension to use it.</p>
      <button type="button" onClick={() => void chrome.runtime.openOptionsPage()}>
        Extension options
      </button>
    </main>
  );
}
