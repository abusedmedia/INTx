import "@mantine/core/styles.css";
import "./shell/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AccentProvider } from "./theme/AccentProvider";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");
createRoot(root).render(
  <StrictMode>
    <AccentProvider>
      <App />
    </AccentProvider>
  </StrictMode>,
);
