import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
const webPort = Number(process.env.CT_ISOLATED_PORT || "5177");
const apiPort = Number(process.env.CT_ISOLATED_API_PORT || "3192");
export default defineConfig({
  root: fileURLToPath(new URL("../../apps/admin", import.meta.url)),
  plugins: [react()],
  server: {
    port: webPort,
    proxy: { "/api": `http://127.0.0.1:${apiPort}` },
    fs: { allow: [fileURLToPath(new URL("../../", import.meta.url))] },
  },
});
