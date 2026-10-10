import { copyFileSync } from "node:fs";
import { resolve } from "node:path";

// The UMD is a served asset, not a second implementation of the protocol.
const services = ["partner-service", "order-service", "marketing-service"];
const selected = process.argv[2] ? [process.argv[2]] : services;
if (selected.some(service => !services.includes(service))) throw new Error("Unknown embed consumer");
const root = resolve(import.meta.dirname, "..");
for (const service of selected) {
  copyFileSync(resolve(root, "packages/admin-embed/index.js"), resolve(root, "packages", service, "public/admin-embed.js"));
}
