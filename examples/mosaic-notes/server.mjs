import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { MosaicServerSdk, verifyGatewayContext } from "@mosaic-base/server-sdk";
import { officialCapability } from "@mosaic-base/shell/bootstrap";
import { createPublicNavigationV2, MOSAIC_PAGE_MOUNT_HEADER, parseMosaicPageMount } from "@mosaic-base/shell/navigation";
import { matches } from "@mosaic-base/permission";
import { createDiscoveryHandler } from "@mosaic-base/app-runtime/server";
import { InputError, openNotesStore, parseId } from "./store.mjs";
import { renderAdmin, renderPublic, renderPersonal, browserPolicy } from "./views.mjs";
import { createNotesHost } from "./runtime.mjs";
import { readAsset } from "./assets.mjs";
import { openAdminWorkspace } from "./admin-workspace.mjs";

process.umask(0o077);
const serviceKey = process.env.MOSAIC_NOTES_SERVICE_KEY || "mosaic-notes";
const scope = process.env.MOSAIC_NOTES_SCOPE || "notes";
if (!/^[a-z][a-z0-9-]{0,49}$/.test(serviceKey) || !/^[a-z][a-z0-9-]{0,43}$/.test(scope))
    throw new Error(
        "Service key and public scope must be lowercase slugs of at most 50 and 44 characters, respectively.",
    );
const secret = process.env.MOSAIC_NOTES_IDENTITY_SECRET || (process.env.MOSAIC_NOTES_IDENTITY_SECRET_FILE ? readFileSync(process.env.MOSAIC_NOTES_IDENTITY_SECRET_FILE, 'utf8').trim() : undefined);
if (!secret)
    throw new Error(
        "Configure the dedicated application identity secret through your protected environment.",
    );
const apiBaseUrl = (
    process.env.MOSAIC_NOTES_API_URL || "http://localhost:8084/api"
).replace(/\/$/, "");
const sdk = new MosaicServerSdk({
    baseUrl: apiBaseUrl,
    serviceKey,
    serviceIdentitySecret: secret,
    cacheTtlMs: 0,
});
const realmKey = process.env.MOSAIC_NOTES_AUTH_REALM || "default-client";
const host = createNotesHost({ sdk, appId: serviceKey, apiBaseUrl, realmKey });
const requestMount = req => parseMosaicPageMount(req.headers[MOSAIC_PAGE_MOUNT_HEADER]);
const publicPagePrefix = mount => mount?.kind === "mount" ? mount.prefix.replace(/\/$/, "") : `/${scope}`;
const isMappedRequest = req => Boolean(req.headers["x-mosaic-portal-origin"]);
const readPageLanguage = url =>
    (url.searchParams.get("locale") ?? url.searchParams.get("lang")) === "zh-CN" ? "zh-CN" : "en-US";
const approvedSite = context => context.site?.realmKey === realmKey ? context.site : null;

async function pageNavigation(mount, showPersonal) {
    const navigation = createPublicNavigationV2(apiBaseUrl, mount);
    const targets = ["mosaic://", "/", "mosaic://docs/"];
    if (showPersonal) targets.push("/mine");
    const [home, root, docs, mine] = await navigation.hrefs(targets).catch(() => []);
    return { home, root, mine, docs, mount };
}
const databasePath = resolve(process.env.MOSAIC_NOTES_DATABASE_PATH || "./data/notes.sqlite");
const store = openNotesStore(databasePath);

const hasPermission = (identity, action) =>
    identity.perms?.some(code => matches(code, `${serviceKey}:notes:${action}`)) === true;
async function adminIdentity(authorization = "") {
    const identity = await sdk.introspect(authorization.replace(/^Bearer\s+/i, ""), "admin");
    return identity.active && identity.embed ? identity : null;
}
const workspace = await openAdminWorkspace({
    databasePath,
    readNotes: () => store.list(),
    async authorize(request) {
        const identity = await adminIdentity(request.headers.get("authorization") ?? "");
        if (!identity) return null;
        if (!hasPermission(identity, "read")) return new Response(null, { status: 403 });
        const locale = request.headers.get("accept-language")?.startsWith("zh") ? "zh-CN" : "en-US";
        return { subjectId: String(identity.user.id), claims: {
            locale, account: identity.user.account, canWrite: hasPermission(identity, "write"),
        } };
    },
});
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
const discover = createDiscoveryHandler({ root: resolve(import.meta.dirname, "dist/mosaic") });
const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    try {
        const url = new URL(req.url, "http://local");
        const path = url.pathname;
        const discovery = await discover(path, req.method);
        if (discovery) return res.writeHead(discovery.status, discovery.headers).end(discovery.body);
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
        if (req.method === "POST" && local === "/.well-known/mosaic-install") {
            if (req.headers.origin || req.headers['x-mosaic-gateway-context'] || req.headers['x-mosaic-gateway-signature'])
                return json(res, 403, { error: "Internal installation only." });
            store.migrate();
            return json(res, 200, { schemaVersion: store.version() });
        }
        const context = verifyGatewayContext(
            {
                context: req.headers["x-mosaic-gateway-context"],
                signature: req.headers["x-mosaic-gateway-signature"],
            },
            secret,
            { audience: serviceKey },
        );
        if (!context)
            return json(res, 403, {
                error: "Use the registered platform Gateway.",
            });
        if (!managing && context.plane === "page" && req.method === "GET" && path.startsWith("/assets/")) {
            const asset = await readAsset(path);
            if (!asset) return json(res, 404, { error: "Asset not found." });
            res.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "no-store" });
            return res.end(asset.body);
        }
        const personalApi = /^\/public\/mine(?:\/([1-9]\d*))?$/.exec(path);
        if (!managing && personalApi && context.plane === "publicApi") {
            if (!["GET", "POST", "PUT", "DELETE"].includes(req.method)) return json(res, 405, { error: "Method unavailable." });
            if (req.method !== "GET") {
                // Cookie authentication requires the browser's actual public origin, not its userId.
                const origin = req.headers.origin;
                const publicHost = req.headers["x-forwarded-host"] || req.headers.host;
                const protocol = req.headers["x-forwarded-proto"] || "http";
                if (!origin || origin !== `${protocol}://${publicHost}`) return json(res, 403, { error: "Same-origin writes required." });
            }
            const site = approvedSite(context);
            const user = site
                ? await sdk.getSiteSession(site, req.method, req.url)
                : isMappedRequest(req) || context.site ? null : await host.user(String(req.headers.cookie || ""));
            if (!user) return json(res, 401, { error: "Sign in required." });
            if (url.searchParams.size) throw new InputError("Query parameters are not supported.");
            const owned = store.forUser({ realmKey, userId: user.userId }), id = personalApi[1];
            if (req.method === "GET" && !id) return json(res, 200, { items: owned.list() });
            if (req.method === "POST" && !id) return json(res, 201, { item: owned.create(await readJson(req)) });
            if (id && ["GET", "PUT", "DELETE"].includes(req.method)) {
                const item = owned.get(id);
                if (!item) return json(res, 404, { error: "Note not found." });
                if (req.method === "GET") return json(res, 200, { item });
                if (req.method === "PUT") return json(res, 200, { item: owned.update(id, await readJson(req)) });
                owned.remove(id); return json(res, 200, { deleted: true });
            }
            return json(res, 405, { error: "Method unavailable." });
        }
        const personalPage = /^\/mine(?:\/([1-9]\d*))?\/?$/.exec(path);
        if (!managing && personalPage && context.plane === "page" && req.method === "GET") {
            const mapped = isMappedRequest(req);
            const site = approvedSite(context);
            if (mapped && !site) return json(res, 404, { error: "Private notes are unavailable on this site." });
            const locale = readPageLanguage(url);
            const mount = requestMount(req);
            if (mapped && mount?.kind !== "mount") return json(res, 503, { error: "Notes mount unavailable." });
            const prefix = publicPagePrefix(mount);
            const { shell, node, browser } = await host.open(mapped ? "" : String(req.headers.cookie || ""));
            try {
                const detailId = personalPage[1] ? parseId(personalPage[1]) : null;
                let rows = [];
                // The mapped session belongs to the browser. The shell renders without private data,
                // then the browser loads it through the approved API and a verified site receipt.
                if (!mapped) {
                    const result = await (await shell.getSdk(officialCapability(node, "mosaic.auth"))).getUser();
                    if (result.error) throw new Error("Identity unavailable");
                    if (!result.data.user) {
                        res.writeHead(303, { Location: `/auth?redirect=${encodeURIComponent(prefix + path + url.search)}`, "Cache-Control": "private, no-store" });
                        return res.end();
                    }
                    const owned = store.forUser({ realmKey, userId: result.data.user.userId });
                    const item = detailId === null ? null : owned.get(detailId);
                    if (detailId !== null && !item) return json(res, 404, { error: "Note not found." });
                    rows = item ? [item] : owned.list();
                }
                const navigation = await pageNavigation(mount, true);
                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store",
                    "Content-Security-Policy": browserPolicy(mapped ? navigation.home : undefined) });
                return res.end(renderPersonal({ locale, scope, realmKey, bootstrap: browser, navigation,
                    pagePrefix: prefix, rows, detailId, siteLogin: mapped }));
            } finally { await shell.dispose(); }
        }
        if (
            !managing &&
            path === "/" &&
            context.plane === "page" &&
            req.method === "GET"
        ) {
            const locale = readPageLanguage(url);
            let site, text, shell;
            try {
                const opened = await host.open();
                shell = opened.shell;
                [site, text] = await Promise.allSettled([
                    shell.getSdk(officialCapability(opened.node, "mosaic.site.config")).then(sdk => sdk.getConfig(locale)),
                    shell.getSdk(officialCapability(opened.node, "mosaic.i18n")).then(sdk => sdk.load("notes", locale)),
                ]);
            } catch { /* Public application content remains readable with an explicit settings error. */ }
            finally { await shell?.dispose(); }
            const navigation = await pageNavigation(requestMount(req), !isMappedRequest(req) || Boolean(approvedSite(context)));
            res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "Content-Security-Policy":
                    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'",
            });
            return res.end(
                renderPublic({
                    locale,
                    navigation,
                    rows: store.list(true),
                    site: site?.status === "fulfilled" ? site.value : null,
                    labels: text?.status === "fulfilled" ? text.value : {},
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
        if (local.startsWith("/_esmapp/") && ["GET", "HEAD"].includes(req.method)) {
            const result = await workspace.fetch(req.url, req.headers, req.method);
            res.writeHead(result.status, Object.fromEntries(result.headers));
            return res.end(Buffer.from(await result.arrayBuffer()));
        }
        if (req.method === "GET" && local === "/admin-embed.js") {
            res.writeHead(200, { "Content-Type": "application/javascript" });
            return res.end(embedScript);
        }
        if (req.method === "GET" && local === "/") {
            res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
            });
            const selected = url.searchParams.get("note");
            return res.end(renderAdmin(workspace.clientEntry, /^[1-9]\d*$/.test(selected ?? "") ? selected : null));
        }
        const route = /^\/api\/notes(?:\/([1-9]\d*))?$/.exec(local);
        if (!route || !["GET", "POST", "PUT", "DELETE"].includes(req.method))
            return json(res, 404, { error: "Not found." });
        const identity = await adminIdentity(req.headers.authorization);
        if (!identity)
            return json(res, 401, {
                error: "A delegated application identity is required.",
            });
        if (!hasPermission(identity, req.method === "GET" ? "read" : "write"))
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
                          canWrite: hasPermission(identity, "write"),
                      },
            );
        if (req.method === "POST" && !id)
            return json(res, 201, { item: store.create(await readJson(req), identity.user.id) });
        if (req.method === "PUT" && id) {
            const item = store.update(id, await readJson(req), identity.user.id);
            return json(
                res,
                item ? 200 : 404,
                item ? { item } : { error: "Note not found." },
            );
        }
        if (req.method === "DELETE" && id)
            return json(res, store.remove(id, identity.user.id) ? 200 : 404, { deleted: true });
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
server.listen(Number(process.env.PORT || 8186), process.env.MOSAIC_NOTES_LISTEN_HOST || "127.0.0.1", () => {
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
