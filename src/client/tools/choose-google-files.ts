import { api } from "../api";
import { openGooglePicker, type GooglePickerView } from "./google-picker";

type Session = {
  appId: string;
  developerKey: string;
  accessToken: string;
  expiresIn: number;
  view: GooglePickerView;
};

/** Opens Google Picker in this window and stores the files Google grants. Returns whether any file was saved. */
export async function chooseGoogleFiles(toolKey: string, view: GooglePickerView): Promise<boolean> {
  const params = new URLSearchParams(window.location.search);
  const appId = params.get("i") ?? "";
  const agentId = params.get("a") ?? "";
  const session = await api<Session>(`/api/connection/${toolKey}/picker-session`, {
    method: "POST",
    body: JSON.stringify({ appId, agentId }),
  });
  const picked = await openGooglePicker({
    appId: session.appId,
    developerKey: session.developerKey,
    oauthToken: session.accessToken,
    view: session.view || view,
  });
  if (picked.length === 0) return false;
  await api(`/api/connection/${toolKey}/picker-items`, {
    method: "POST",
    body: JSON.stringify({ appId, agentId, items: picked }),
  });
  return true;
}
