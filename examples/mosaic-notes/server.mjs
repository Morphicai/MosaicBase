import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { BaseHttpService, createOptimusClient } from "@mosaic-base/client-sdk";
import { OptimusServerSdk, verifyGatewayContext } from "@mosaic-base/server-sdk";
import { matches } from "@mosaic-base/permission";
import { InputError, openNotesStore } from "./store.mjs";
import { renderAdmin, renderPublic } from "./views.mjs";

process.umask(0o077);
const serviceKey = process.env.MOSAIC_NOTES_SERVICE_KEY || "mosaic-notes";
const scope = process.env.MOSAIC_NOTES_SCOPE || "notes";
if (![serviceKey, scope].every((value) => /^[a-z][a-z0-9-]{0,43}$/.test(value)))
    throw new Error(
        "Application key and scope must be lowercase slugs up to 44 characters.",
    );
const secret = process.env.MOSAIC_NOTES_IDENTITY_SECRET;
if (!secret)
    throw new Error(
        "Configure the dedicated application identity secret through your protected environment.",
    );
const apiBaseUrl = (
    process.env.MOSAIC_NOTES_API_URL || "http://localhost:8084/api"
).replace(/\/$/, "");
const sdk = new OptimusServerSdk({
    baseUrl: apiBaseUrl,
    serviceKey,
    serviceIdentitySecret: secret,
    cacheTtlMs: 0,
});
const client = createOptimusClient({
    appId: serviceKey,
    http: new BaseHttpService({
        baseURL: apiBaseUrl,
        timeout: 5000,
        withCredentials: false,
    }),
    i18n: { cacheTtlMs: 0 },
});
const store = openNotesStore(
    resolve(process.env.MOSAIC_NOTES_DATABASE_PATH || "./data/notes.sqlite"),
);
const embedScript = readFileSync(
    createRequire(import.meta.url).resolve("@mosaic-base/admin-embed"),
);
const json = (res, status, value) => {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(value));
};
async function readJson(req) {
    if (!String(req.headers["content-type"]).startsWith("application/json"))
        throw new InputError("Use application/json.", 415);
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) throw new InputError("Request too large.", 413);
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
        throw new InputError("Invalid JSON.");
    }
}
const manifest = (admin) => ({
    manifestVersion: 1,
    name: "Mosaic Notes",
    entryType: admin ? "embed" : "zone",
    ...(admin
        ? {
              embedPath: "/",
              menuTitle: "Notes",
              permCode: `${serviceKey}:notes:read`,
          }
        : { pathPrefix: `/${scope}` }),
    healthPath: "/health",
    metricsPath: "/metrics-lite",
    permissions: {
        notes: {
            purpose: "Application-owned notes",
            actions: {
                read: { source: "explicit" },
                write: { source: "explicit" },
            },
        },
    },
    install: { version: 1, required: true },
});
const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    try {
        const url = new URL(req.url, "http://local");
        const path = url.pathname;
        const managing = path === "/manage" || path.startsWith("/manage/");
        const local = managing ? path.slice("/manage".length) || "/" : path;
        if (req.method === "GET" && local === "/health")
            return json(res, 200, {
                status: "ok",
                schemaVersion: store.version(),
            });
        if (req.method === "GET" && local === "/metrics-lite")
            return json(res, 200, {
                uptime: process.uptime(),
                memory: {
                    rssMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
                },
            });
        if (req.method === "GET" && local === "/.well-known/optimus-manifest")
            return json(res, 200, manifest(managing));
        if (req.method === "POST" && local === "/.well-known/optimus-install") {
            if (req.headers.origin)
                return json(res, 403, { error: "Internal installation only." });
            store.migrate();
            return json(res, 200, { schemaVersion: store.version() });
        }
        const context = verifyGatewayContext(
            {
                context: req.headers["x-optimus-gateway-context"],
                signature: req.headers["x-optimus-gateway-signature"],
            },
            secret,
            { audience: serviceKey },
        );
        if (!context)
            return json(res, 403, {
                error: "Use the registered platform Gateway.",
            });
        if (
            !managing &&
            path === "/" &&
            context.plane === "page" &&
            req.method === "GET"
        ) {
            const locale =
                url.searchParams.get("locale") === "zh-CN" ? "zh-CN" : "en-US";
            const [site, text] = await Promise.allSettled([
                client.site.getConfig(locale),
                client.i18n.load("notes", locale),
            ]);
            res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "Content-Security-Policy":
                    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'",
            });
            return res.end(
                renderPublic({
                    locale,
                    scope,
                    rows: store.list(true),
                    site: site.status === "fulfilled" ? site.value : null,
                    labels: text.status === "fulfilled" ? text.value : {},
                }),
            );
        }
        if (
            !managing &&
            path === "/public/notes" &&
            context.plane === "publicApi" &&
            req.method === "GET"
        )
            return json(res, 200, { items: store.list(true) });
        if (!managing || context.plane !== "admin")
            return json(res, 404, { error: "Not found." });
        if (req.method === "GET" && local === "/admin-embed.js") {
            res.writeHead(200, { "Content-Type": "application/javascript" });
            return res.end(embedScript);
        }
        if (req.method === "GET" && local === "/") {
            res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
            });
            return res.end(renderAdmin());
        }
        const route = /^\/api\/notes(?:\/([1-9]\d*))?$/.exec(local);
        if (!route || !["GET", "POST", "PUT", "DELETE"].includes(req.method))
            return json(res, 404, { error: "Not found." });
        const token = String(req.headers.authorization || "").replace(
            /^Bearer\s+/i,
            "",
        );
        const identity = await sdk.introspect(token, "admin");
        if (!identity.active || !identity.embed)
            return json(res, 401, {
                error: "A delegated application identity is required.",
            });
        const permission = `${serviceKey}:notes:${
            req.method === "GET" ? "read" : "write"
        }`;
        if (!identity.perms?.some((code) => matches(code, permission)))
            return json(res, 403, { error: "Permission denied." });
        const id = route[1];
        if (req.method === "GET")
            return json(
                res,
                200,
                id
                    ? { item: store.get(id) }
                    : {
                          items: store.list(),
                          canWrite: identity.perms.some((code) =>
                              matches(code, `${serviceKey}:notes:write`),
                          ),
                      },
            );
        if (req.method === "POST" && !id)
            return json(res, 201, { item: store.create(await readJson(req)) });
        if (req.method === "PUT" && id) {
            const item = store.update(id, await readJson(req));
            return json(
                res,
                item ? 200 : 404,
                item ? { item } : { error: "Note not found." },
            );
        }
        if (req.method === "DELETE" && id)
            return json(res, store.remove(id) ? 200 : 404, { deleted: true });
        return json(res, 405, { error: "Method unavailable." });
    } catch (error) {
        return json(res, error instanceof InputError ? error.status : 503, {
            error:
                error instanceof InputError
                    ? error.message
                    : "Application service unavailable.",
        });
    }
});
server.listen(Number(process.env.PORT || 8182), "127.0.0.1", () => {
    if (process.send)
        process.send({ type: "ready", port: server.address().port });
    else console.log("Mosaic Notes listening on port " + server.address().port);
});
const close = () =>
    server.close(() => {
        store.close();
        process.exit(0);
    });
process.on("SIGTERM", close);
process.on("SIGINT", close);
process.on("message", (message) => {
    if (message?.action === "stop") close();
});
