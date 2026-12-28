import { defineConfig } from "vite";
import tailwind from "@tailwindcss/postcss";
import { resolve } from "node:path";

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  experimental: {
    renderBuiltUrl(file, { hostType, hostId }) {
      if (hostType !== "html") return { relative: true };
      return (hostId.endsWith("checkout.html") ? "/__MOSAIC_CHECKOUT_MOUNT__/" : "/__MOSAIC_SHOP_MOUNT__/") + file;
    },
  },
  esbuild: { jsx: "automatic" },
  resolve: { dedupe: ["react", "react-dom", "radix-ui", "lucide-react", "class-variance-authority", "tailwind-merge", "clsx"] },
  css: { postcss: { plugins: [tailwind()] } },
  build: { outDir: resolve(import.meta.dirname, "../dist/shop"), emptyOutDir: true,
    rollupOptions: { input: {
      index: resolve(import.meta.dirname, "index.html"),
      checkout: resolve(import.meta.dirname, "checkout.html"),
    } },
    commonjsOptions: { include: [/node_modules/, /packages[\\/](auth-sdk|auth-ui|shell|commerce-contract|commerce-web-sdk|brand|site-contract|common)[\\/]/] } },
});
