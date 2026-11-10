// Mosaic 部署闭环演示应用:Node 22 零依赖。
// 被部署控制面(openspec deployment-control-plane 5.1/7.2)用作
// 「开发 → 注册 → 触发部署 → healthy」全链验证的靶应用。
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 3100);
const STARTED = new Date().toISOString();
let hits = 0;

createServer((req, res) => {
    if (req.url === "/healthz") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok", started: STARTED }));
        return;
    }
    hits += 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
        app: "demo",
        path: req.url,
        message: "Mosaic deploy loop demo",
        started: STARTED,
        hits,
    }));
}).listen(PORT, () => {
    console.log(`demo listening on ${PORT}`);
});
