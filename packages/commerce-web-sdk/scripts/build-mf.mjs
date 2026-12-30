import { buildOfficialFederation } from "../../shell/scripts/build-mf.mjs";
import { resolve } from "node:path";

await buildOfficialFederation({ root: resolve(import.meta.dirname, ".."), role: "commerce", exposes: { "./buyer": "./dist/federation.js" } });
