import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("./src/extension/", import.meta.url));
const outDir = fileURLToPath(new URL("./dist/extension", import.meta.url));

function entry(name: string): string {
  return fileURLToPath(new URL(name, new URL("./src/extension/", import.meta.url)));
}

function stripCrossorigin(): Plugin {
  return {
    name: "strip-crossorigin",
    transformIndexHtml(html) {
      return html.replaceAll(" crossorigin", "");
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk") file.code = file.code.replaceAll('.crossOrigin=""', "");
      }
    },
  };
}

export default defineConfig({
  root,
  base: "./",
  publicDir: "public",
  plugins: [react(), stripCrossorigin()],
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        panel: entry("panel.html"),
        options: entry("options.html"),
        background: entry("background.ts"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
