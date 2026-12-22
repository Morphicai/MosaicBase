import { build } from "vite";
import { readFile, readdir, writeFile } from "node:fs/promises";

await build({
  ssr: { noExternal: true },
  build: {
    ssr: "src/order-workspace-server.jsx",
    outDir: "../dist/admin-workspace/server",
    rollupOptions: { output: { entryFileNames: "render.mjs" } },
  },
});

await build({
  mode: "workspace",
  build: {
    outDir: "../dist/admin-workspace/browser",
    manifest: true,
    rollupOptions: {
      input: "src/esmapp-commerce-entry.jsx",
      preserveEntrySignatures: "strict",
    },
  },
});


const workspace = "../dist/admin-workspace";
const browser = JSON.parse(await readFile(`${workspace}/browser/.vite/manifest.json`, "utf8"));
const entry = browser["src/esmapp-commerce-entry.jsx"];
const assets = await readdir(`${workspace}/browser/assets`);
await writeFile(`${workspace}/manifest.json`, JSON.stringify({
  protocolMajor: 1,
  appId: "order-service",
  appVersion: entry.file,
  serverEntry: "server/render.mjs",
  clientEntry: entry.file,
  styles: entry.css ?? [],
  assets: assets.map(file => `assets/${file}`),
  renderMode: "replace",
}, null, 2));
