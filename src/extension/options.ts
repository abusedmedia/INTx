import { deploymentOrigin } from "./origin.ts";
import { loadGrantedOrigin, saveOrigin } from "./storage.ts";
import "./setup.css";

const form = document.querySelector<HTMLFormElement>("#origin-form");
const input = document.querySelector<HTMLInputElement>("#origin");
const status = document.querySelector<HTMLElement>("#status");
if (!form || !input || !status) throw new Error("Missing options form");

const current = await loadGrantedOrigin();
if (current) input.value = current;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const origin = deploymentOrigin(input.value);
  if (!origin) {
    status.textContent = "Use https, or http://localhost for local development.";
    return;
  }
  void saveOrigin(origin).then((saved) => {
    if (!saved) {
      status.textContent = "Allow the extension to use that address.";
      return;
    }
    input.value = origin;
    status.textContent = "Saved. Open the INTx side panel.";
  });
});
