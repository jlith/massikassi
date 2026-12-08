import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // The cost-sharing code lives in ../shared.
    fs: { allow: [".."] },
    // Used only when running Vite on its own (npm run dev:lite); with the SWA CLI, port 4280 does the routing.
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 7071}` },
  },
});
