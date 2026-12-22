import { buildFederation } from "../../shell/scripts/build-mf.mjs";
import { resolve } from "node:path";

await buildFederation({ root: resolve(import.meta.dirname, ".."), name: "mosaic_commerce",
    targets: ["browser"], exposes: { "./buyer": "./dist/federation.js" } });
