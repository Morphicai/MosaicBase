import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
const root = resolve(import.meta.dirname, "../..");
const requireSdk = createRequire(
    resolve(root, "packages/server-sdk/package.json"),
);
const { OptimusServerSdk } = requireSdk("./dist/index.js");
const serviceKey = process.env.MOSAIC_EXAMPLE_SERVICE_KEY || "audit-demo";
const sdk = new OptimusServerSdk({
    baseUrl: process.env.MOSAIC_EXAMPLE_API_URL || "http://localhost:8084/api",
    serviceKey,
    serviceIdentitySecret: process.env.MOSAIC_EXAMPLE_IDENTITY_SECRET,
    cacheTtlMs: 0,
});
let records = [{ id: 1, title: "Welcome to a composable service" }],
    installed = false,
    failInstall = process.env.MOSAIC_EXAMPLE_FAIL_INSTALL === "true",
    menuTitle = "Mosaic demo service";
let entryPermission = serviceKey + ":records:read";
const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();
let recent = [];
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Mosaic service</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:14px system-ui;margin:24px;background:#fff;color:#161616}body.dark{background:#171717;color:#eee}button,input{font:inherit;padding:8px;border:1px solid #aaa;border-radius:6px}li{padding:8px}#status{margin:16px 0}</style></head><body><h1>Mosaic service</h1><p id="context"></p><p id="status">Connecting to the host…</p><form id="form"><input id="title" aria-label="Record title" required placeholder="Record title"><button>Add record</button></form><ul id="records"></ul><button id="refresh-token">Refresh identity</button><script src="./admin-embed.js"></script><script>
(async()=>{let ctx;const status=document.getElementById('status');const renderContext=()=>{document.body.classList.toggle('dark',ctx.theme==='dark');document.getElementById('context').textContent=ctx.user.account+' · '+ctx.locale+' · '+ctx.theme;};
try{ctx=await OptimusAdminEmbed.init({baseOrigin:new URL(document.baseURI).origin,timeoutMs:10000});renderContext();}catch(e){console.error('Embed init: '+e.message);status.textContent='Open this page from Mosaic Base';document.getElementById('form').hidden=true;return;}
OptimusAdminEmbed.onTokenRefresh(token=>{ctx.token=token;});if(OptimusAdminEmbed.onContextChange)OptimusAdminEmbed.onContextChange(value=>{ctx={...ctx,...value};renderContext();});
async function load(){const r=await fetch('./api/records',{headers:{Authorization:'Bearer '+ctx.token}});if(!r.ok)throw Error('Access denied ('+r.status+')');const rows=await r.json();document.getElementById('records').replaceChildren(...rows.map(row=>{const li=document.createElement('li');li.textContent=row.title;return li;}));status.textContent='Connected';}
document.getElementById('form').onsubmit=async e=>{e.preventDefault();const r=await fetch('./api/records',{method:'POST',headers:{Authorization:'Bearer '+ctx.token,'Content-Type':'application/json'},body:JSON.stringify({title:document.getElementById('title').value})});status.textContent=r.ok?'Saved':'Access denied ('+r.status+')';if(r.ok)await load();};document.getElementById('refresh-token').onclick=async()=>{try{ctx.token=await OptimusAdminEmbed.requestToken();await load();}catch{status.textContent='Identity unavailable. Retry.';}};try{await load();}catch(e){status.textContent=e.message;}})();
</script></body></html>`;
const server = createServer(async (req, res) => {
    recent.push(Date.now());
    recent = recent.filter((t) => t > Date.now() - 60000);
    const path = new URL(req.url, "http://local").pathname;
    const json = (status, data) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
    };
    if (path === "/health") return json(200, { status: "ok" });
    if (path === "/metrics-lite")
        return json(200, {
            memory: {
                rssMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
            },
            uptime: Math.floor(process.uptime()),
            eventLoop: { p99: loop.percentile(99) / 1e6 },
            requests: { lastMinute: { count: recent.length } },
        });
    if (path === "/.well-known/optimus-manifest")
        return json(200, {
            manifestVersion: 1,
            entryType: "embed",
            embedPath: "/",
            embedUrl: `http://127.0.0.1:${server.address().port}/`,
            menuTitle,
            permCode: entryPermission,
            permissions: {
                records: {
                    purpose: "Demo records",
                    actions: {
                        read: { source: "explicit" },
                        write: { source: "explicit" },
                    },
                },
            },
            install: { version: 1, required: true },
            trustLevel: "first-party",
        });
    if (path === "/.well-known/optimus-install" && req.method === "POST") {
        if (req.headers.origin)
            return json(403, { error: "server installation only" });
        if (failInstall)
            return json(503, { error: "demonstration install failure" });
        installed = true;
        return json(200, { installed });
    }
    if (path === "/admin-embed.js") {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        return res.end(
            readFileSync(resolve(root, "packages/admin-embed/index.js")),
        );
    }
    if (path === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        return res.end(html);
    }
    if (path === "/api/records") {
        try {
            const token = String(req.headers.authorization || "").replace(
                /^Bearer\s+/i,
                "",
            );
            const result = await sdk.introspect(token, "admin", serviceKey);
            if (
                !result.active ||
                !result.perms?.some(
                    (p) =>
                        p === "*" ||
                        p === serviceKey + ":records:*" ||
                        p ===
                            serviceKey +
                                ":records:" +
                                (req.method === "POST" ? "write" : "read"),
                )
            )
                return json(403, { error: "denied" });
            if (req.method === "POST") {
                let raw = "";
                for await (const chunk of req) raw += chunk;
                if (raw.length > 10000)
                    return json(400, { error: "too large" });
                const value = JSON.parse(raw);
                if (typeof value.title !== "string" || !value.title.trim())
                    return json(400, { error: "title required" });
                records.push({
                    id: records.length + 1,
                    title: value.title.trim(),
                });
            }
            return json(200, records);
        } catch {
            return json(401, { error: "invalid identity" });
        }
    }
    json(404, { error: "not found" });
});
server.listen(Number(process.env.PORT) || 0, "127.0.0.1", () => {
    if (process.send)
        process.send({ type: "ready", port: server.address().port });
    else console.log("Mosaic service listening on " + server.address().port);
});
process.on("message", (message) => {
    if (message.action === "install-ready") failInstall = false;
    if (message.action === "change-manifest") {
        menuTitle = message.title;
        if (message.permission) entryPermission = message.permission;
    }
    if (message.action === "stop") server.close(() => process.exit(0));
    if (process.send) process.send({ id: message.id, ok: true });
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
