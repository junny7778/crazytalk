import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
const teacherPort = Number(process.env.CT_ISOLATED_TEACHER_PORT || "5178");
const apiPort = Number(process.env.CT_ISOLATED_API_PORT || "3192");
export default defineConfig({
  root: fileURLToPath(new URL("../../apps/teacher", import.meta.url)),
  publicDir: fileURLToPath(new URL("../../apps/admin/public", import.meta.url)),
  plugins: [react()],
  server: {
    port: teacherPort,
    proxy: { "/api": `http://127.0.0.1:${apiPort}` },
    fs: { allow: [fileURLToPath(new URL("../../", import.meta.url))] },
  },
});
