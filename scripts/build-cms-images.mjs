import { spawn, execFileSync } from "node:child_process";
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    writeFileSync,
    readFileSync,
    rmSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
export const repositoryRoot = resolve(import.meta.dirname, "..");
const finished = (child) =>
    new Promise((yes, no) => {
        child.once("error", no);
        child.once("exit", (code) =>
            code === 0
                ? yes()
                : no(Error("Build subprocess failed (" + code + ")")),
        );
    });
export async function prepareCmsBuild({ withRedis = false, withNotes = false, withStorage = false, withContent = false, commit } = {}) {
    // Resolve HEAD once so the archive, image metadata and run configuration name the same source.
    const baseCommit = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", (commit ?? "HEAD") + "^{commit}"], {
        cwd: repositoryRoot,
        encoding: "utf8",
    }).trim();
    const artifacts = mkdtempSync(join(tmpdir(), "mosaic-container-"));
    const context = join(artifacts, "source");
    mkdirSync(context);
    const archive = spawn("git", ["archive", baseCommit], {
        cwd: repositoryRoot,
        stdio: ["ignore", "pipe", "inherit"],
    });
    const unpack = spawn("tar", ["-x", "-C", context], {
        stdio: ["pipe", "inherit", "inherit"],
    });
    archive.stdout.pipe(unpack.stdin);
    await Promise.all([finished(archive), finished(unpack)]);
    // Snapshot tracked changes to build inputs, rather than a stale hard-coded patch list.
    // Untracked sources must first be committed so candidate builds cannot silently omit them.
    const inputs = ['Dockerfile*', '.dockerignore', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'docker-compose.*', 'packages/', 'examples/', 'scripts/', 'deploy/'];
    const gitPaths = args => execFileSync('git', args, { cwd: repositoryRoot, encoding: 'utf8' }).split('\0').filter(Boolean);
    const untracked = commit ? [] : gitPaths(['ls-files', '--others', '--exclude-standard', '-z', '--', ...inputs]);
    if (untracked.length) throw Error('Commit new build sources before acceptance: ' + untracked.join(', '));
    const patches = commit ? [] : gitPaths(['diff', '--name-only', '--diff-filter=ACMRT', '-z', baseCommit, '--', ...inputs]);
    const hashes = {};
    for (const path of patches) {
        mkdirSync(dirname(join(context, path)), { recursive: true });
        cpSync(join(repositoryRoot, path), join(context, path));
        hashes[path] = createHash("sha256")
            .update(readFileSync(join(context, path)))
            .digest("hex");
    }
    // An archive of HEAD must also reflect source files removed in the candidate worktree.
    const sourceDeletions = commit ? [] : gitPaths(['diff', '--name-only', '--diff-filter=D', '-z', baseCommit, '--', ...inputs]);
    for (const path of sourceDeletions) rmSync(join(context, path), { force: true });
    for (const path of [
        ".env.context-private",
        "packages/core/data/context-private.sqlite",
        "packages/portal/.next/context-private",
        "packages/mosaic-admin/logs/context-private.log",
        ".agents/context-private",
    ]) {
        mkdirSync(dirname(join(context, path)), { recursive: true });
        writeFileSync(
            join(context, path),
            "SYNTHETIC_CONTEXT_MARKER_MUST_NOT_SHIP",
        );
    }
    const imagePrefix = "mosaic-acceptance-" + randomUUID().slice(0, 8);
    const targets = ["core", "portal", "admin", "default-site", ...(withNotes ? ["notes"] : []), ...(withRedis ? ["cache"] : []), ...(withStorage ? ["rustfs"] : []), ...(withContent ? ["zone-content"] : [])];
    const images = Object.fromEntries(targets.map(name => [
        name, commit ? "mosaic/local-" + name + ":git-" + baseCommit.slice(0, 12) : imagePrefix + "-" + name + ":local",
    ]));
    const state = { artifacts, context, baseCommit, hashes, sourceDeletions, imagePrefix, withRedis, withNotes, withStorage, withContent, images };
    writeFileSync(
        join(artifacts, "build-state.json"),
        JSON.stringify(state, null, 2),
    );
    const target = Object.fromEntries(
        targets.map((name) => [
            name,
            {
                context,
                dockerfile: name === "rustfs" ? "Dockerfile.rustfs" : name === "zone-content" ? "packages/zone-content/Dockerfile" : "Dockerfile",
                ...(["rustfs", "zone-content"].includes(name) ? {} : { target: name }),
                ...(commit && { labels: { "org.opencontainers.image.revision": baseCommit } }),
                tags: [images[name]],
            },
        ]),
    );
    writeFileSync(
        join(artifacts, "bake.json"),
        JSON.stringify(
            {
                group: { default: { targets } },
                target,
            },
            null,
            2,
        ),
    );
    return state;
}
export async function buildCmsImages(state) {
    const build = spawn(
        "docker",
        [
            "buildx",
            "bake",
            "-f",
            join(state.artifacts, "bake.json"),
            "--load",
            "--progress",
            "plain",
        ],
        { cwd: state.context, stdio: "inherit" },
    );
    await finished(build);
    writeFileSync(
        join(state.artifacts, "images.json"),
        JSON.stringify({ services: Object.fromEntries(Object.entries(state.images).map(([name, image]) => [name, { image }])) }, null, 2) + "\n",
    );
    writeFileSync(
        join(state.artifacts, "build-complete.json"),
        JSON.stringify(
            { baseCommit: state.baseCommit, imagePrefix: state.imagePrefix },
            null,
            2,
        ),
    );
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
    const args = process.argv.slice(2);
    const commitIndex = args.indexOf("--commit");
    const commit = commitIndex === -1 ? undefined : args[commitIndex + 1];
    if (commitIndex !== -1 && (!commit || commit.startsWith("-"))) throw Error("--commit requires a Git revision");
    const state = await prepareCmsBuild({ commit, withRedis: args.includes("--with-redis"), withNotes: args.includes("--with-notes"), withStorage: args.includes("--with-storage"), withContent: args.includes("--with-content") });
    console.log("BUILD_STATE " + join(state.artifacts, "build-state.json"));
    await buildCmsImages(state);
    console.log("BUILD_COMPLETE " + state.imagePrefix);
    console.log("IMAGE_OVERLAY " + join(state.artifacts, "images.json"));
}
