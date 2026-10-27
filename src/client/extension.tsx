import { createContext, useContext, useMemo, type ReactNode } from "react";

export type ExtensionApi = {
  active: boolean;
  origin: string | null;
  open: (path: string) => void;
};

const ExtensionContext = createContext<ExtensionApi>({
  active: false,
  origin: null,
  open: (path) => {
    window.location.assign(path);
  },
});

export function ExtensionProvider({
  origin,
  open,
  children,
}: {
  origin: string;
  open: (path: string) => void;
  children: ReactNode;
}) {
  const value = useMemo<ExtensionApi>(() => ({ active: true, origin, open }), [origin, open]);
  return <ExtensionContext.Provider value={value}>{children}</ExtensionContext.Provider>;
}

export function useExtension(): ExtensionApi {
  return useContext(ExtensionContext);
}
