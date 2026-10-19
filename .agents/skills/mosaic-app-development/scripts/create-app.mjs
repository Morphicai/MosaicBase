import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createApplication } from "../../../../scripts/lib/app-generator.mjs";
const root = resolve(import.meta.dirname, "../../../..");

/** Workspace entrypoint; the distributed kit supplies its own independent CLI. */
export function createApp({ key, scope, out, repository = root }) {
    return createApplication({ key, scope, out, workspaceRoot: repository, templateRoot: resolve(repository, "examples/mosaic-notes") });
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
    try {
        const args = process.argv.slice(2), options = {};
        for (let i=0; i<args.length; i+=2) {
            if (!["--key","--scope","--out"].includes(args[i]) || !args[i+1] || options[args[i].slice(2)]) throw new Error("Usage: --key mosaic-app --scope app --out packages/mosaic-app");
            options[args[i].slice(2)] = args[i+1];
        }
        console.log(JSON.stringify(createApp(options), null, 2));
    } catch (error) { console.error(error.message); process.exitCode = 1; }
}
