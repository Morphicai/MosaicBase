import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import react from "@vitejs/plugin-react";

const adminUi = fileURLToPath(new URL("../../mosaic-admin/src/components/ui", import.meta.url));

const workspaceScope = ":where([data-esmapp-instance], [data-esmapp-overlay-instance])";
const scopeWorkspaceStyles = {
  postcssPlugin: "commerce-workspace-scope",
  OnceExit(root) {
    root.walkRules(rule => {
      for (let parent = rule.parent; parent && parent.type !== "root"; parent = parent.parent) {
        if (parent.type === "rule" || parent.name?.endsWith("keyframes")) return;
      }
      rule.selectors = rule.selectors.map(selector => {
        if (selector === ":root" || selector === ":host") return workspaceScope;
        if (selector === ".dark") return ".dark " + workspaceScope;
        return workspaceScope + " " + selector;
      });
    });
  },
};

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: "./",
  resolve: {
    alias: { "@mosaic-admin/editor": fileURLToPath(new URL("../../mosaic-admin/src/components/editor", import.meta.url)), "@mosaic-admin/ui": adminUi, "@/components/ui": adminUi },
    dedupe: ["react", "react-dom", "radix-ui", "lucide-react", "class-variance-authority", "tailwind-merge", "clsx"],
  },
  css: { postcss: { plugins: [tailwind(), ...(mode === "workspace" ? [scopeWorkspaceStyles] : [])] } },
  build: { outDir: "../dist/admin", emptyOutDir: true, commonjsOptions: { include: [/node_modules/, /packages[\\/]permission/] } },
  ssr: { external: ["@mosaic-base/permission"], noExternal: true },
  optimizeDeps: { include: ["@mosaic-base/permission"] },
  server: { port: 8105 },
}));
