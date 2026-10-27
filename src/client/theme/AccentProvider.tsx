import { MantineProvider } from "@mantine/core";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_ACCENT, isAccentColor, type AccentColor } from "../../accent";
import { createIntxTheme } from "./theme";

const AccentContext = createContext<{
  accent: AccentColor;
  setAccent: (accent: AccentColor) => void;
}>({
  accent: DEFAULT_ACCENT,
  setAccent: () => {},
});

export function useAccent() {
  return useContext(AccentContext);
}

export function AccentProvider({ children }: { children: ReactNode }) {
  const [accent, setAccent] = useState<AccentColor>(DEFAULT_ACCENT);

  useEffect(() => {
    fetch("/api/theme")
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { accent?: string };
        if (body.accent && isAccentColor(body.accent)) setAccent(body.accent);
      })
      .catch(() => {});
  }, []);

  const theme = useMemo(() => createIntxTheme(accent), [accent]);

  return (
    <AccentContext.Provider value={{ accent, setAccent }}>
      <MantineProvider theme={theme} defaultColorScheme="light">
        {children}
      </MantineProvider>
    </AccentContext.Provider>
  );
}
