import { createRequire } from "node:module";
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    readdirSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { resolve, join, relative, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { packageDependencyNotices } from "./package-cms-notices.mjs";

/** Copy installed production dependency edges, including present optional/peer edges, without orphan build packages. */
export function packageRuntime(root, appDirectory, destination) {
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
            const found = require.resolve
                .paths(name + "/package.json")
                ?.map((search) => join(search, name))
                .find((path) => existsSync(join(path, "package.json")));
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
            const locations = new Set([join(output,"node_modules",name),join(destination,relative(root,found))]);
            for(const link of locations){
                if(link===target)continue;
                mkdirSync(dirname(link),{recursive:true});
                if(!existsSync(link))symlinkSync(relative(dirname(link),target),link,'dir');
            }
        }
        return output;
    }
    copyPackage(resolve(root, appDirectory));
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
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
    for (const [target, app] of [
        ["core", "packages/core"],
        ["portal", "packages/portal"],
        ["default-site", "packages/default-site"],
        ["admin", "packages/mosaic-admin"],
        ["notes", "examples/mosaic-notes"],
    ]) {
        const destination = '/out/'+target;
        if (target !== 'admin') {
            const inventory=packageRuntime(process.cwd(),app,destination);
            console.log('Packaged '+target+': '+inventory.length+' installed production packages');
        } else {
            const standalone=join(process.cwd(),app,'.next/standalone');
            if(!existsSync(standalone))throw Error('Next standalone output missing for '+target);
            cpSync(standalone,destination,{recursive:true,verbatimSymlinks:true});
            cpSync(join(process.cwd(),app,'.next/static'),join(destination,app,'.next/static'),{recursive:true});
            cpSync(join(process.cwd(),app,'public'),join(destination,app,'public'),{recursive:true});
            const inventory=[];
            function collect(directory){for(const entry of readdirSync(directory,{withFileTypes:true})){if(entry.isSymbolicLink())continue;const path=join(directory,entry.name);if(entry.isDirectory())collect(path);else if(entry.name==='package.json'){const pkg=JSON.parse(readFileSync(path,'utf8'));if(pkg.name)inventory.push({name:pkg.name,path:relative(destination,directory)});}}}
            collect(destination);writeFileSync(join(destination,'runtime-packages.json'),JSON.stringify(inventory,null,2));
            console.log('Packaged '+target+': official Next standalone output');
        }
        if (target === 'core') {
            cpSync(join(process.cwd(), 'deploy/runtime'), join(destination, 'deploy/runtime'), { recursive: true });
            for (const [producer, source] of [['shell','packages/shell'],['auth','packages/auth-sdk'],['content','packages/client-sdk']])
                for (const runtime of ['browser', 'node'])
                    cpSync(join(process.cwd(), source, 'dist/mf', runtime), join(destination, 'mf/official', producer, runtime), { recursive: true });
        }
        packageNotices(process.cwd(), destination);
    }
}
