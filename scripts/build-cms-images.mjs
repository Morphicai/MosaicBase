import { spawn, execFileSync } from "node:child_process";
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    writeFileSync,
    readFileSync,
} from "node:fs";
import { resolve, join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
export const repositoryRoot = resolve(import.meta.dirname, "..");
export const dockerPatchPaths = [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "licenses/redis-7.4.11/LICENSE.txt",
    "licenses/redis-7.4.11/source.json",
    "package.json",
    "packages/mosaic-admin/package.json",
    "packages/optimus-api/src/shared/casl/casl-ability.factory.ts",
    "packages/optimus-api/src/system/oss/chunk-upload.module.ts",
    "packages/optimus-api/src/system/oss/chunk-upload.service.ts",
    "packages/optimus-api/src/system/oss/dto/large-uploadfile.dto.ts",
    "packages/optimus-api/src/system/oss/oss.controller.ts",
    "packages/optimus-api/src/system/oss/oss.module.ts",
    "packages/optimus-api/src/system/oss/oss.service.ts",
    "packages/optimus-api/src/system/ws/dtos/large-uploadfile.dto.ts",
    "packages/optimus-api/src/system/ws/large-uploadfile.gateway.ts",
    "packages/optimus-api/src/system/ws/ws.module.ts",
    "packages/database-config/package.json",
    "packages/database-config/src/database-config.mysql.ts",
    "packages/optimus-api/src/system/oss/utils/jpeg-thumbnail.ts",
    "packages/optimus-api/src/system/oss/aliyun-oss.service.ts",
    "packages/optimus-api/src/system/oss/s3-storage.service.ts",
    "packages/optimus-api/src/instrument.ts",
    "packages/optimus-api/src/shared/shared.module.ts",
    "packages/optimus-api/src/business/client-user/client-user.module.ts",
    "packages/optimus-api/src/system/client-auth/client-auth.module.ts",
    "packages/optimus-api/src/system/client-auth/smtp-contact-verification.sender.ts",
    "packages/optimus-api/src/shared/utils/nodemailer.ts",
    "packages/optimus-api/src/system/user/user.controller.ts",
    "packages/optimus-api/src/system/user/user.service.ts",
    "packages/optimus-api/src/system/oss/local-storage.service.ts",
    "packages/optimus-api/src/system/oss/storage-config.service.ts",
    "packages/optimus-next/next.config.ts",
    "packages/mosaic-admin/next.config.ts",
    "packages/optimus-api/package.json",
    "packages/optimus-api/tsconfig.build.json",
    "packages/optimus-next/package.json",
    "pnpm-lock.yaml",
    "scripts/package-cms-runtime.mjs",
    "scripts/package-cms-notices.mjs",
    "Dockerfile",
    ".dockerignore",
    "docker-compose.cms.yml",
    "packages/mosaic-admin/src/lib/server-api.ts",
    "packages/mosaic-admin/src/components/article-editor-form.tsx",
    "packages/optimus-next/src/app/api/health/route.ts",
    "packages/cache-redis/src/redis-cache.service.ts",
    "packages/optimus-api/src/system/cache/cache.factory.ts",
    "packages/optimus-api/src/system/cache/cache.module.ts",
    "packages/optimus-api/src/system/cache/auth-state-entry.entity.ts",
    "packages/optimus-api/src/system/cache/database-auth-state.service.ts",
    "packages/optimus-api/src/shared/database/sentry-typeorm-logger.ts",
    "packages/optimus-api/src/migrations/1792100000000-DatabaseAuthState.ts",
    "packages/optimus-api/src/system/client-auth/auth-control-plane.service.ts",
    "packages/mosaic-admin/src/lib/auth-management.ts",
    "packages/mosaic-admin/src/components/auth/auth-workspace.tsx",
    "packages/optimus-next/src/components/docs/content.ts",
    "docker-compose.redis.yml",
];
const finished = (child) =>
    new Promise((yes, no) => {
        child.once("error", no);
        child.once("exit", (code) =>
            code === 0
                ? yes()
                : no(Error("Build subprocess failed (" + code + ")")),
        );
    });
export async function prepareCmsBuild({ withRedis = false } = {}) {
    const artifacts = mkdtempSync(join(tmpdir(), "mosaic-container-"));
    const context = join(artifacts, "source");
    mkdirSync(context);
    const archive = spawn("git", ["archive", "HEAD"], {
        cwd: repositoryRoot,
        stdio: ["ignore", "pipe", "inherit"],
    });
    const unpack = spawn("tar", ["-x", "-C", context], {
        stdio: ["pipe", "inherit", "inherit"],
    });
    archive.stdout.pipe(unpack.stdin);
    await Promise.all([finished(archive), finished(unpack)]);
    const hashes = {};
    for (const path of dockerPatchPaths) {
        mkdirSync(dirname(join(context, path)), { recursive: true });
        cpSync(join(repositoryRoot, path), join(context, path));
        hashes[path] = createHash("sha256")
            .update(readFileSync(join(context, path)))
            .digest("hex");
    }
    for (const path of [
        ".env.context-private",
        "packages/optimus-api/data/context-private.sqlite",
        "packages/optimus-next/.next/context-private",
        "packages/mosaic-admin/logs/context-private.log",
        ".agents/context-private",
    ]) {
        mkdirSync(dirname(join(context, path)), { recursive: true });
        writeFileSync(
            join(context, path),
            "SYNTHETIC_CONTEXT_MARKER_MUST_NOT_SHIP",
        );
    }
    const baseCommit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: repositoryRoot,
        encoding: "utf8",
    }).trim();
    const imagePrefix = "mosaic-acceptance-" + randomUUID().slice(0, 8);
    const state = { artifacts, context, baseCommit, hashes, imagePrefix, withRedis };
    writeFileSync(
        join(artifacts, "build-state.json"),
        JSON.stringify(state, null, 2),
    );
    const targets = ["core", "portal", "admin", ...(withRedis ? ["cache"] : [])];
    const target = Object.fromEntries(
        targets.map((name) => [
            name,
            {
                context,
                dockerfile: "Dockerfile",
                target: name,
                tags: [imagePrefix + "-" + name + ":local"],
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
        join(state.artifacts, "build-complete.json"),
        JSON.stringify(
            { baseCommit: state.baseCommit, imagePrefix: state.imagePrefix },
            null,
            2,
        ),
    );
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
    const state = await prepareCmsBuild({ withRedis: process.argv.includes("--with-redis") });
    console.log("BUILD_STATE " + join(state.artifacts, "build-state.json"));
    await buildCmsImages(state);
    console.log("BUILD_COMPLETE " + state.imagePrefix);
}
