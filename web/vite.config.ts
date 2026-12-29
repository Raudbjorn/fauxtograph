import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backend = process.env.VITE_BACKEND_URL ?? "http://127.0.0.1:4200";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: "127.0.0.1",
    proxy: {
      "/api": { target: backend, changeOrigin: false },
      "/v3": { target: backend, changeOrigin: false },
      "/browser": { target: backend, changeOrigin: false },
      "/cool": { target: backend, changeOrigin: false, ws: true },
      "^/s/[^/]+/[^/]+/(data|sign|approve|cancel|status|page|download)": {
        target: backend,
        changeOrigin: false,
      },
      "^/sp[0-9a-f]{32}/si[0-9a-f]{32}\\.pdf$": {
        target: backend,
        changeOrigin: false,
      },
    },
  },
});
