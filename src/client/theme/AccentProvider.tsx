import { MantineProvider } from "@mantine/core";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_ACCENT, isAccentColor, type AccentColor } from "../../accent";
import { DEFAULT_COMPANY_NAME } from "../../branding";
import { createIntxTheme } from "./theme";

type Branding = {
  accent: AccentColor;
  companyName: string;
  companyLogo: string;
};

const AccentContext = createContext<Branding>({
  accent: DEFAULT_ACCENT,
  companyName: DEFAULT_COMPANY_NAME,
  companyLogo: "",
});

export function useAccent() {
  return useContext(AccentContext);
}

export function useBranding() {
  return useContext(AccentContext);
}

export function AccentProvider({ children }: { children: ReactNode }) {
  const [branding, setBranding] = useState<Branding>({
    accent: DEFAULT_ACCENT,
    companyName: DEFAULT_COMPANY_NAME,
    companyLogo: "",
  });

  useEffect(() => {
    fetch("/api/theme")
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as {
          accent?: string;
          companyName?: string;
          companyLogo?: string;
        };
        const accent = body.accent && isAccentColor(body.accent) ? body.accent : DEFAULT_ACCENT;
        const companyName =
          typeof body.companyName === "string" && body.companyName.trim()
            ? body.companyName.trim()
            : DEFAULT_COMPANY_NAME;
        const companyLogo = typeof body.companyLogo === "string" ? body.companyLogo.trim() : "";
        setBranding({ accent, companyName, companyLogo });
        document.title = companyName;
      })
      .catch(() => {});
  }, []);

  const theme = useMemo(() => createIntxTheme(branding.accent), [branding.accent]);

  return (
    <AccentContext.Provider value={branding}>
      <MantineProvider theme={theme} defaultColorScheme="light">
        {children}
      </MantineProvider>
    </AccentContext.Provider>
  );
}
