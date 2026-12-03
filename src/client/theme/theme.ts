import { createTheme } from "@mantine/core";
import type { AccentColor } from "../../accent";

export function createIntxTheme(accent: AccentColor) {
  return createTheme({
    primaryColor: accent,
    defaultRadius: 0,
    radius: {
      xs: "0",
      sm: "0",
      md: "0",
      lg: "0",
      xl: "0",
    },
    shadows: {
      xs: "none",
      sm: "none",
      md: "none",
      lg: "none",
      xl: "none",
    },
    fontFamily:
      'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    headings: {
      fontWeight: "700",
    },
    colors: {
      gray: [
        "#f8f9fa",
        "#f1f3f5",
        "#e9ecef",
        "#dee2e6",
        "#ced4da",
        "#adb5bd",
        "#868e96",
        "#495057",
        "#343a40",
        "#212529",
      ],
    },
    other: {
      mainBackground: "#f8f9fa",
    },
  });
}
