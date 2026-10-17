import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { resolve, dirname, basename, relative, join, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
const root = resolve(import.meta.dirname, "../../../..");
export function createApp({ key, scope, out, repository = root }) {
    if (
        ![key, scope].every(
            (value) =>
                typeof value === "string" &&
                /^[a-z][a-z0-9-]{0,43}$/.test(value),
        )
    )
        throw new Error(
            "Use lowercase application key/scope slugs up to 44 characters.",
        );
    const target = resolve(repository, out || "");
    const parts = relative(repository, target).split(sep);
    if (
        parts.length !== 2 ||
        !["packages", "examples"].includes(parts[0]) ||
        !/^[a-z][a-z0-9-]*$/.test(parts[1])
    )
        throw new Error(
            "Choose a new direct child of packages/ or examples/ in this repository.",
        );
    if (existsSync(target))
        throw new Error("Target already exists; no files were changed.");
    if (parts[0] === "examples" && parts[1] !== "mosaic-notes")
        throw new Error(
            "Generated workspace applications belong in packages/ (already included by the workspace glob).",
        );
    const source = resolve(repository, "examples/mosaic-notes");
    const prefix = "MOSAIC_" + scope.replaceAll("-", "_").toUpperCase();
    const temporary = join(
        dirname(target),
        "." + basename(target) + "-" + randomUUID(),
    );
    mkdirSync(temporary, { recursive: true });
    try {
        for (const path of [
            "server.mjs",
            "store.mjs",
            "views.mjs",
            "runtime.mjs",
            "assets.mjs",
            "browser.mjs",
            "sdk.mjs",
            "contracts.d.ts",
            "build.mjs",
            "tests",
            ".gitignore",
        ])
            cpSync(join(source, path), join(temporary, path), {
                recursive: true,
            });
        const serverPath = join(temporary, "server.mjs");
        let server = readFileSync(serverPath, "utf8").replaceAll(
            "MOSAIC_NOTES_",
            prefix + "_",
        );
        server = server
            .replace('|| "mosaic-notes"', "|| " + JSON.stringify(key))
            .replace('|| "notes"', "|| " + JSON.stringify(scope))
            .replace("process.env.PORT || 8186", "process.env.PORT || 0");
        writeFileSync(serverPath, server);
        const pkg = JSON.parse(
            readFileSync(join(source, "package.json"), "utf8"),
        );
        pkg.name = "@mosaic-base/" + parts[1];
        writeFileSync(
            join(temporary, "package.json"),
            JSON.stringify(pkg, null, 2) + "\n",
        );
        writeFileSync(
            join(temporary, "mosaic-app.json"),
            JSON.stringify({ key, scope, envPrefix: prefix }, null, 2) + "\n",
        );
        const primary = {
            key,
            name: parts[1],
            baseUrl: "http://127.0.0.1:REPLACE_PORT",
            scope,
            entryType: "zone",
            pathPrefix: "/" + scope,
            enabled: true,
            healthPath: "/health",
            trustLevel: "third-party",
            grants: ["auth:introspect", "shell-config:read"],
            gatewayTargets: {
                page: { serviceKey: key, basePath: "" },
                publicApi: { serviceKey: key, basePath: "/public" },
                internal: { serviceKey: key, basePath: "" },
            },
        };
        const admin = {
            key: key + "-admin",
            name: parts[1] + " administration",
            baseUrl: "http://127.0.0.1:REPLACE_PORT/manage",
            scope: scope + "-admin",
            entryType: "embed",
            embedUrl: "http://127.0.0.1:REPLACE_PORT/manage/",
            menuTitle: parts[1],
            permCode: key + ":notes:read",
            enabled: true,
            healthPath: "/health",
            trustLevel: "third-party",
            grants: [],
            gatewayTargets: { admin: { serviceKey: key, basePath: "/manage" } },
        };
        writeFileSync(
            join(temporary, "registration.json"),
            JSON.stringify({ primary, admin }, null, 2) + "\n",
        );
        writeFileSync(
            join(temporary, "README.md"),
            `# ${parts[1]}\n\nGenerated from the current [Mosaic reference](../../examples/mosaic-notes/README.md). This is a starting note model; implement your own approved business spec and migration before delivery.\n\nIdentity: ${key}; public scope: /${scope}; administration entry: ${key}-admin. Configuration uses ${prefix}_API_URL, ${prefix}_IDENTITY_SECRET, ${prefix}_DATABASE_PATH and PORT. Use your protected environment editor; no secrets are generated here. The default port is dynamic; configure PORT for a stable deployment.\n\nRun pnpm install from the workspace root, build the Shell/Auth/content MF producers and SDKs, run pnpm --filter ${pkg.name} build, configure the service owner and browser/Node MF mappings using the reference guide, then mx-env run --no-global -- pnpm --filter ${pkg.name} start. Run pnpm --filter ${pkg.name} test. Inspect registration.json and replace only its runtime address placeholder before using the authorized administration API; this script has not registered anything.\n\nThe application owns its database. Read/write authorization, signed Gateway boundaries and publication isolation must remain intact when replacing the example model. See the [application guide](../../docs/APPLICATIONS.md).\n`,
        );
        if (existsSync(target))
            throw new Error(
                "Target appeared while preparing; no existing files were changed.",
            );
        renameSync(temporary, target);
        return {
            path: target,
            key,
            scope,
            envPrefix: prefix,
            package: pkg.name,
        };
    } catch (error) {
        rmSync(temporary, { recursive: true, force: true });
        throw error;
    }
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
    try {
        const args = process.argv.slice(2);
        const options = {};
        for (let i = 0; i < args.length; i += 2) {
            if (
                !["--key", "--scope", "--out"].includes(args[i]) ||
                !args[i + 1]
            )
                throw new Error(
                    "Usage: --key mosaic-app --scope app --out packages/mosaic-app",
                );
            options[args[i].slice(2)] = args[i + 1];
        }
        console.log(JSON.stringify(createApp(options), null, 2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
