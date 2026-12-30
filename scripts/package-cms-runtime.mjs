import { createRequire } from "node:module";
import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    readdirSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { resolve, join, relative, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { packageDependencyNotices } from "./package-cms-notices.mjs";

function findDependency(require, name) {
    return require.resolve.paths(name + "/package.json")
        ?.map(search => join(search, name))
        .find(path => existsSync(join(path, "package.json")));
}

function linkDependency(target, link) {
    if (link === target || existsSync(link)) return;
    if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(link);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(relative(dirname(link), target), link, "dir");
}

/** Copy installed production dependency edges, including present optional/peer edges, without orphan build packages. */
export function packageRuntime(root, appDirectory, destination, { externals } = {}) {
    // Synthetic sentinels used by the isolated image acceptance must be rejected by .dockerignore.
    for (const path of [
        ".env.context-private",
        "packages/core/data/context-private.sqlite",
        "packages/portal/.next/context-private",
        "packages/mosaic-admin/logs/context-private.log",
        ".agents/context-private",
    ])
        if (existsSync(join(root, path)))
            throw Error("Private state entered the Docker build context");
    root = realpathSync(root);
    const visited = new Map();
    function copyPackage(packagePath) {
        packagePath = realpathSync(packagePath);
        if (visited.has(packagePath)) return visited.get(packagePath);
        const packageRelative = relative(root, packagePath);
        if (packageRelative.startsWith("..") || packageRelative.startsWith("/"))
            throw Error("Dependency escaped build workspace");
        const output = join(destination, packageRelative);
        visited.set(packagePath, output);
        const pkg = JSON.parse(
            readFileSync(join(packagePath, "package.json"), "utf8"),
        );
        mkdirSync(output, { recursive: true });
        if (packageRelative.startsWith("packages/") || packageRelative.startsWith("examples/")) {
            const applicationRuntimeFiles = pkg.name === "@mosaic-base/app-runtime" ? pkg.files : [];
            for (const item of [
                "package.json",
                ...applicationRuntimeFiles,
                "index.js",
                "LICENSE",
                "dist",
                "assets",
                ".next",
                "public",
                "next.config.ts",
                "server.mjs", "store.mjs", "views.mjs", "runtime.mjs", "assets.mjs",
                "admin-workspace.mjs", "admin-editor.mjs",
            ])
                if (existsSync(join(packagePath, item)) && !(pkg.name === '@mosaic-base/portal' && ['.next', 'public', 'next.config.ts'].includes(item)))
                    cpSync(join(packagePath, item), join(output, item), {
                        recursive: true,
                        verbatimSymlinks: true,
                        filter: (source) =>
                            source !== join(packagePath, ".next/cache"),
                    });
        } else
            cpSync(packagePath, output, {
                recursive: true,
                verbatimSymlinks: true,
                filter: (source) =>
                    source !== join(packagePath, "node_modules"),
            });
        const require = createRequire(join(packagePath, "package.json"));
        const dependencies = {
            ...pkg.dependencies,
            ...pkg.optionalDependencies,
            ...pkg.peerDependencies,
        };
        for (const name of Object.keys(dependencies)) {
            const found = findDependency(require, name);
            if (!found) {
                if (
                    pkg.dependencies?.[name] &&
                    !pkg.optionalDependencies?.[name]
                )
                    throw Error(
                        "Missing required production dependency " +
                            pkg.name +
                            " -> " +
                            name,
                    );
                continue;
            }
            const target = copyPackage(found);
            linkDependency(target, join(output, "node_modules", name));
            linkDependency(target, join(destination, relative(root, found)));
        }
        return output;
    }

    const app = resolve(root, appDirectory);
    if (externals) {
        const require = createRequire(join(app, "package.json"));
        for (const name of externals) {
            const found = findDependency(require, name);
            if (!found) throw Error("Missing standalone runtime dependency " + name + " for " + appDirectory);
            // The generated server and Next itself both resolve through this node_modules.
            linkDependency(copyPackage(found), join(destination, "node_modules", name));
        }
    } else {
        copyPackage(app);
    }
    const inventory = [...visited.keys()].map((path) => ({
        name: JSON.parse(readFileSync(join(path, "package.json"), "utf8")).name,
        path: relative(root, path),
    }));
    writeFileSync(
        join(destination, "runtime-packages.json"),
        JSON.stringify(inventory, null, 2),
    );
    return inventory;
}

function packageNextStandalone(root, app, destination, externals) {
    const build = join(root, app, ".next");
    const standalone = join(build, "standalone");
    if (!existsSync(join(standalone, app, "server.js"))) {
        throw Error("Next standalone server missing for " + app);
    }
    cpSync(standalone, destination, { recursive: true, verbatimSymlinks: true });
    cpSync(join(build, "static"), join(destination, app, ".next/static"), { recursive: true });
    cpSync(join(root, app, "public"), join(destination, app, "public"), { recursive: true });
    if (externals) packageRuntime(root, app, destination, { externals });

    const inventory = [];
    function collect(directory) {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) collect(path);
            else if (entry.isFile() && entry.name === "package.json") {
                const pkg = JSON.parse(readFileSync(path, "utf8"));
                if (pkg.name) inventory.push({ name: pkg.name, path: relative(destination, directory) });
            }
        }
    }
    collect(destination);
    writeFileSync(join(destination, "runtime-packages.json"), JSON.stringify(inventory, null, 2));
}

export function packageStandaloneSite(root, app, destination, additionalExternals = []) {
    // Webpack server externals and the native image optimizer can escape Next's file trace.
    packageNextStandalone(root, app, destination, ["react", "react-dom", "sharp", ...additionalExternals]);
}

export function packageNotices(root, destination) {
    mkdirSync(destination, { recursive: true });
    cpSync(join(root, 'licenses/redis-7.4.11'), join(destination, 'licenses/redis-7.4.11'), { recursive: true });
    for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md'])
        cpSync(join(root, name), join(destination, name));
    for (const path of [
        'packages/mosaic-admin/src/components/ui/LICENSE.md',
        'packages/mosaic-admin/vendor/ALTCHA_LICENSE.txt',
        'packages/mosaic-admin/vendor/SHADCN_LICENSE.md',
    ]) {
        mkdirSync(dirname(join(destination, path)), { recursive: true });
        cpSync(join(root, path), join(destination, path));
    }
    packageDependencyNotices(root, destination);
}
/** Package each official release without replacing the other generation's artifacts. */
export function packageOfficialMf(root, destination) {
    const require = createRequire(import.meta.url);
    const { OFFICIAL_MF_ROLES, OFFICIAL_MF_GENERATIONS, OFFICIAL_MF_CATALOG, officialMfTargets } =
        require("../packages/common/dist/utils/official-mf-catalog");
    const official = join(destination, "mf/official");
    for (const generation of OFFICIAL_MF_GENERATIONS) {
        for (const role of OFFICIAL_MF_ROLES) {
            const { folder, workspacePackage, optional } = OFFICIAL_MF_CATALOG[role];
            const source = join(root, "packages", workspacePackage, "dist/mf");
            const sourceGeneration = generation === "legacy" ? source : join(source, generation);
            const outputGeneration = generation === "legacy" ? official : join(official, generation);
            const targets = officialMfTargets(role);
            if (optional && targets.every(target => !existsSync(join(sourceGeneration, target)))) continue;
            for (const target of targets) {
                const bundle = join(sourceGeneration, target);
                if (!existsSync(join(bundle, "mf-manifest.json"))) {
                    throw new Error("Missing official MF bundle for " + generation + " " + role + " " + target);
                }
                cpSync(bundle, join(outputGeneration, folder, target), { recursive: true });
            }
        }
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
    for (const [target, app] of [
        ["core", "packages/core"],
        ["portal", "packages/portal"],
        ["default-site", "packages/default-site"],
        ["admin", "packages/mosaic-admin"],
        ["notes", "examples/mosaic-notes"],
    ]) {
        const destination = '/out/'+target;
        if (target === "admin") {
            packageNextStandalone(process.cwd(), app, destination);
            console.log("Packaged " + target + ": Next standalone output");
        } else if (target === "default-site" && process.env.MOSAIC_NEXT_STANDALONE === "1") {
            packageStandaloneSite(process.cwd(), app, destination);
            console.log("Packaged " + target + ": Next standalone output");
        } else {
            const inventory = packageRuntime(process.cwd(), app, destination);
            console.log("Packaged " + target + ": " + inventory.length + " installed production packages");
        }
        if (target === 'core') {
            cpSync(join(process.cwd(), 'deploy/runtime'), join(destination, 'deploy/runtime'), { recursive: true });
            packageOfficialMf(process.cwd(), destination);
        }
        packageNotices(process.cwd(), destination);
    }
}
