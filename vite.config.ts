import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [
    react(),
    cloudflare({
      remoteBindings: process.env.CLOUDFLARE_REMOTE_BINDINGS !== "false",
      inspectorPort: false,
    }),
  ],
  server: {
    port: 5173,
    strictPort: true,
  },
});
