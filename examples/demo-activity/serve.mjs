/**
 * demo-activity 的零依赖静态服务器:服务本目录的 index.html,
 * 并把 @optimus/admin-embed 的 UMD 文件映射成 /admin-embed.js——
 * 示例不复制 SDK 文件,永远用包里的最新版。
 * 起法: node serve.mjs  (默认 5190)
 *
 * 除页面外还要伺候两个平台会来打的口,这也是子应用接入的最小面:
 *   /health                        探测器 15s 一轮,只看 HTTP 状态码
 *   /.well-known/optimus-manifest  manifest 拉取器 60s 一轮,固定路径不可改
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5190);

const routes = {
    "/": { file: join(here, "index.html"), type: "text/html; charset=utf-8" },
    "/index.html": { file: join(here, "index.html"), type: "text/html; charset=utf-8" },
    "/admin-embed.js": {
        file: join(here, "../../packages/admin-embed/index.js"),
        type: "application/javascript; charset=utf-8",
    },
    // 路径是协议 v1 写死的,平台不会去登记里读它——固定路径才能让「拉不到」
    // 明确是子应用的问题,而不是"是不是登记的路径填错了"
    "/.well-known/optimus-manifest": {
        file: join(here, "optimus-manifest.json"),
        type: "application/json; charset=utf-8",
    },
};

createServer(async (req, res) => {
    const path = new URL(req.url, "http://x").pathname;

    // 探测器只看状态码,但返回体照 partner-service 的形状写,免得后面有人
    // 加了"顺带读一下 status 字段"的逻辑时这个示例第一个坏
    if (path === "/health") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(
            JSON.stringify({ status: "ok", timestamp: new Date().toISOString(), uptime: process.uptime() }),
        );
        return;
    }

    const route = routes[path];
    if (!route) {
        res.writeHead(404).end("not found");
        return;
    }
    try {
        const body = await readFile(route.file);
        res.writeHead(200, { "Content-Type": route.type }).end(body);
    } catch (e) {
        res.writeHead(500).end(String(e));
    }
}).listen(PORT, () => console.log(`demo-activity: http://localhost:${PORT}`));
