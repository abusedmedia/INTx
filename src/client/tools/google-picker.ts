export type GooglePickerView = "drive" | "sheets" | "docs";

export type PickedGoogleFile = {
  id: string;
  name: string;
  mimeType: string;
};

type PickerDoc = { id?: string; name?: string; mimeType?: string };

type DocsView = {
  setIncludeFolders: (on: boolean) => DocsView;
  setSelectFolderEnabled: (on: boolean) => DocsView;
};

type PickerBuilder = {
  addView: (view: DocsView) => PickerBuilder;
  setOAuthToken: (token: string) => PickerBuilder;
  setDeveloperKey: (key: string) => PickerBuilder;
  setAppId: (id: string) => PickerBuilder;
  enableFeature: (feature: string) => PickerBuilder;
  setCallback: (cb: (data: { action?: string; docs?: PickerDoc[] }) => void) => PickerBuilder;
  build: () => { setVisible: (visible: boolean) => void };
};

type GooglePickerApi = {
  DocsView: new (viewId?: string) => DocsView;
  ViewId: { SPREADSHEETS: string; DOCUMENTS: string };
  PickerBuilder: new () => PickerBuilder;
  Feature: { MULTISELECT_ENABLED: string };
  Action: { PICKED: string; CANCEL: string };
};

declare global {
  interface Window {
    gapi?: { load: (name: string, cb: () => void) => void };
    google?: { picker?: GooglePickerApi };
  }
}

const FILE_ID = /^[A-Za-z0-9_-]{1,256}$/;

let loading: Promise<void> | null = null;

export function openGooglePicker(input: {
  appId: string;
  developerKey: string;
  oauthToken: string;
  view: GooglePickerView;
}): Promise<PickedGoogleFile[]> {
  return loadPickerApi().then(
    () =>
      new Promise((resolve, reject) => {
        const picker = window.google?.picker;
        if (!picker) {
          reject(new Error("Google Picker did not load."));
          return;
        }
        const view = pickerView(picker, input.view);
        const built = new picker.PickerBuilder()
          .addView(view)
          .setOAuthToken(input.oauthToken)
          .setDeveloperKey(input.developerKey)
          .setAppId(input.appId)
          .enableFeature(picker.Feature.MULTISELECT_ENABLED)
          .setCallback((data) => {
            if (data.action === picker.Action.CANCEL) {
              resolve([]);
              return;
            }
            if (data.action !== picker.Action.PICKED) return;
            resolve(pickedFiles(data.docs ?? []));
          })
          .build();
        built.setVisible(true);
      }),
  );
}

function pickerView(picker: GooglePickerApi, view: GooglePickerView): DocsView {
  if (view === "sheets") return new picker.DocsView(picker.ViewId.SPREADSHEETS);
  if (view === "docs") return new picker.DocsView(picker.ViewId.DOCUMENTS);
  return new picker.DocsView().setIncludeFolders(true).setSelectFolderEnabled(true);
}

function pickedFiles(docs: PickerDoc[]): PickedGoogleFile[] {
  const files: PickedGoogleFile[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    const id = doc.id?.trim() ?? "";
    if (!FILE_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    files.push({
      id,
      name: doc.name?.trim().slice(0, 255) ?? "",
      mimeType: doc.mimeType?.trim().slice(0, 200) ?? "",
    });
  }
  return files;
}

function loadPickerApi(): Promise<void> {
  if (window.google?.picker) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const fail = (error: Error) => {
      loading = null;
      reject(error);
    };
    const start = () => {
      const gapi = window.gapi;
      if (!gapi) {
        fail(new Error("Google Picker did not load."));
        return;
      }
      gapi.load("picker", () => {
        if (!window.google?.picker) {
          fail(new Error("Google Picker did not load."));
          return;
        }
        resolve();
      });
    };
    if (window.gapi) {
      start();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onload = () => start();
    script.onerror = () => fail(new Error("Google Picker did not load."));
    document.head.appendChild(script);
  });
  return loading;
}
