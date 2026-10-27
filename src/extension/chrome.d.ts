export {};

declare global {
  const chrome: {
    cookies: {
      get(details: { url: string; name: string }): Promise<{ value: string; domain: string; name: string } | null>;
      onChanged: {
        addListener(
          callback: (change: { cookie: { name: string; domain: string; value: string } }) => void,
        ): void;
      };
    };
    permissions: {
      contains(details: { origins: string[] }): Promise<boolean>;
      request(details: { origins: string[] }): Promise<boolean>;
    };
    runtime: {
      openOptionsPage(): Promise<void>;
      sendMessage(message: { type: string }): Promise<unknown>;
      onMessage: {
        addListener(callback: (message: { type?: string } | undefined) => void): void;
      };
    };
    sidePanel: {
      setPanelBehavior(behavior: { openPanelOnActionClick: boolean }): Promise<void>;
    };
    storage: {
      local: {
        get(key: string): Promise<Record<string, unknown>>;
        set(items: Record<string, unknown>): Promise<void>;
      };
    };
    tabs: {
      create(details: { url: string }): Promise<unknown>;
    };
  };
}
