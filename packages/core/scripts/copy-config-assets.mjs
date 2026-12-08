import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 确定性拷贝配置资产(nest-cli assets 的构建后兜底)。
 *
 * 背景:nest build 的资产复制基于 chokidar 事件流,在 Docker 构建链的
 * I/O / inotify 压力下会静默丢失——进程 exit 0 但 dist/shared/config 为空,
 * 运行时报 "Config file not found: prod.yml" 崩溃循环(Air 阶段验证实测,
 * notes/MF 构建后复现率显著上升)。构建产物不该依赖事件流,这里显式同步;
 * 且校验 prod.yml 必须落位,缺失即 exit 1,让构建链响亮失败而不是产出坏镜像。
 */
const pkgRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const srcDir = join(pkgRoot, "src", "shared", "config");
const outDir = join(pkgRoot, "dist", "shared", "config");

const files = readdirSync(srcDir).filter((f) => f.endsWith(".yml"));
if (files.length === 0) {
    console.error(`[copy-config-assets] no *.yml under ${srcDir}`);
    process.exit(1);
}
mkdirSync(outDir, { recursive: true });
for (const file of files) copyFileSync(join(srcDir, file), join(outDir, file));

if (!existsSync(join(outDir, "prod.yml"))) {
    console.error(`[copy-config-assets] prod.yml missing after copy: ${outDir}`);
    process.exit(1);
}
console.log(`[copy-config-assets] ${files.length} yml -> dist/shared/config`);

const skillSource = join(pkgRoot, "src", "system", "mcp", "assets", "mosaic-cms", "SKILL.md");
const skillOutput = join(pkgRoot, "dist", "src", "system", "mcp", "assets", "mosaic-cms", "SKILL.md");
if (!existsSync(skillSource)) {
    console.error(`[copy-config-assets] CMS Skill missing: ${skillSource}`);
    process.exit(1);
}
mkdirSync(dirname(skillOutput), { recursive: true });
copyFileSync(skillSource, skillOutput);
if (!existsSync(skillOutput)) {
    console.error(`[copy-config-assets] CMS Skill missing after copy: ${skillOutput}`);
    process.exit(1);
}
console.log("[copy-config-assets] CMS Skill -> dist/src/system/mcp/assets/mosaic-cms/SKILL.md");
