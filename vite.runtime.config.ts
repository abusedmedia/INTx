import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  define: {
    "process.env.NODE_ENV": JSON.stringify("development"),
  },
  build: {
    outDir: "public/app-runtime",
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 1400,
    rollupOptions: {
      input: "src/app-runtime/main.ts",
      treeshake: false,
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE") return;
        warn(warning);
      },
      output: {
        format: "iife",
        name: "IntxAppRuntime",
        entryFileNames: "app-runtime.js",
        inlineDynamicImports: true,
        assetFileNames: "app-runtime[extname]",
      },
    },
  },
});
