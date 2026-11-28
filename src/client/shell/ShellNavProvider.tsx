import { useDisclosure } from "@mantine/hooks";
import { createContext, useContext, type ReactNode } from "react";

const MOBILE_NAV = "(max-width: 48em)";

type ShellNav = {
  mobileOpened: boolean;
  desktopOpened: boolean;
  toggleNav: () => void;
  closeMobile: () => void;
};

const ShellNavContext = createContext<ShellNav | null>(null);

function isMobileNav(): boolean {
  return typeof window !== "undefined" && window.matchMedia(MOBILE_NAV).matches;
}

export function ShellNavProvider({ children }: { children: ReactNode }) {
  const [mobileOpened, mobile] = useDisclosure(false);
  const [desktopOpened, desktop] = useDisclosure(true);

  return (
    <ShellNavContext.Provider
      value={{
        mobileOpened,
        desktopOpened,
        toggleNav() {
          if (isMobileNav()) mobile.toggle();
          else desktop.toggle();
        },
        closeMobile: mobile.close,
      }}
    >
      {children}
    </ShellNavContext.Provider>
  );
}

export function useShellNav(): ShellNav {
  const value = useContext(ShellNavContext);
  if (!value) throw new Error("useShellNav needs ShellNavProvider.");
  return value;
}

export { MOBILE_NAV };
