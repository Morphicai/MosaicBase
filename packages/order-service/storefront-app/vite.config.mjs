import { defineConfig } from "vite";
import tailwind from "@tailwindcss/postcss";
import { resolve } from "node:path";

export default defineConfig({
  root: import.meta.dirname,
  base: "/shop/",
  esbuild: { jsx: "automatic" },
  resolve: { dedupe: ["react", "react-dom", "radix-ui", "lucide-react", "class-variance-authority", "tailwind-merge", "clsx"] },
  css: { postcss: { plugins: [tailwind()] } },
  build: { outDir: resolve(import.meta.dirname, "../dist/shop"), emptyOutDir: true,
    commonjsOptions: { include: [/node_modules/, /packages[\\/](shell|commerce-web-sdk|commerce-provider-paddle|brand|site-contract)[\\/]/] } },
});
