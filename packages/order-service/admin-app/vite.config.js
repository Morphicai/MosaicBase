import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { outDir: "../public/admin", emptyOutDir: true, commonjsOptions: { include: [/node_modules/, /packages[\\/]permission/] } },
  optimizeDeps: { include: ["@mosaic-base/permission"] },
  server: { port: 8105 },
});
