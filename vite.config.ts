import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

const cloudflareEnv = process.env.CLOUDFLARE_ENV;

export default defineConfig({
  plugins: [
    react(),
    cloudflare({
      remoteBindings: process.env.CLOUDFLARE_REMOTE_BINDINGS !== "false",
      inspectorPort: false,
      ...(cloudflareEnv
        ? { persistState: { path: `.wrangler/${cloudflareEnv}` } }
        : {}),
    }),
  ],
  server: {
    port: 5173,
    strictPort: true,
  },
});
