import {demoClassInLookup} from "./classInLookup";
import {surveyRelay} from "./surveyRelay";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(({ mode }) => ({
  cacheDir: mode === "business" ? "node_modules/.vite-business" : "node_modules/.vite-demo",
  plugins: [react(), ...(mode === "business" ? [] : [surveyRelay(), demoClassInLookup()])],
  server: { ...(mode === "business" ? { port: 5175, proxy: { "/api": { target: "http://127.0.0.1:3011" } } } : {}), fs: { allow: ["../.."] } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("exceljs") || id.includes("jszip")) return "vendor-excel";
            if (id.includes("recharts") || id.includes("d3-")) return "vendor-charts";
            if (
              id.includes("react-dom") ||
              id.includes("react-router") ||
              id.includes("@remix-run") ||
              id.includes("scheduler") ||
              /node_modules[\\/]react[\\/]/.test(id)
            ) {
              return "vendor-react";
            }
          }
        },
      },
    },
  },
}));
