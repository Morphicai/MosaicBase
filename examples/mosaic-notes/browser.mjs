import { createModuleLoader, officialCapability, officialModule, startShell } from "@mosaic-base/shell/bootstrap";
import { createPublicNavigationV2 } from "@mosaic-base/shell/navigation";

const config = JSON.parse(document.getElementById("notes-bootstrap").textContent);
const { scope, locale, realmKey, bootstrap, detailId, siteLogin = false, navigation = {} } = config;
const authKey = officialCapability(bootstrap, "mosaic.auth");
const noteHref = href => href ? href + "?locale=" + locale : null;
const mineHref = noteHref(navigation.mine);
const pageNavigation = createPublicNavigationV2("/api", navigation.mount);
const $ = id => document.getElementById(id), zh = locale === "zh-CN";
const text = zh ? { ready: "会话已验证", pending: "正在验证会话…", empty: "暂无私有笔记。", edit: "编辑", remove: "删除", confirm: "确认删除", detail: "打开详情", failed: "操作失败，请重试。", unavailable: "能力或会话暂不可用，请重新连接。", missing: "笔记不存在或无权访问。" }
    : { ready: "Session verified", pending: "Verifying session…", empty: "No private notes yet.", edit: "Edit", remove: "Delete", confirm: "Confirm delete", detail: "Open detail", failed: "Operation failed. Try again.", unavailable: "Capability or session unavailable. Reconnect to retry.", missing: "Note not found or access denied." };
let notes, auth, host, currentShell, generation = 0, editing = detailId, busy = false;
function preferences() {
    try {
        const selected = localStorage.getItem("mosaic-theme"); // Existing site's public preference contract.
        document.body.classList.toggle("dark", selected === "dark" || (selected !== "light" && matchMedia("(prefers-color-scheme: dark)").matches));
    } catch { /* Storage may be unavailable; no identity or credential is kept here. */ }
}
preferences(); window.addEventListener("storage", preferences);
function controls() { for (const el of [...$("editor").elements, ...$("records").querySelectorAll("button")]) el.disabled = busy || !notes; }
function failure(message) { $("error").hidden = false; $("error").textContent = message; }
function pending() {
    const signIn = $("site-signin");
    if (signIn) { signIn.hidden = true; signIn.disabled = false; signIn.onclick = null; }
    generation++; notes = null; auth = null;
    $("private").hidden = true; $("records").replaceChildren(); controls(); $("status").textContent = text.pending;
}
function render(rows, hrefs) {
    $("records").replaceChildren(...rows.map((row, index) => {
        const article = document.createElement("article"); article.dataset.noteId = row.id;
        const title = document.createElement("h2"); title.textContent = row.title;
        const body = document.createElement("p"); body.textContent = row.body;
        const actions = document.createElement("div"); actions.className = "actions";
        if (hrefs[index]) {
            const link = document.createElement("a"); link.href = noteHref(hrefs[index]); link.textContent = text.detail;
            actions.append(link);
        }
        const edit = document.createElement("button"); edit.textContent = text.edit; edit.disabled = busy;
        edit.onclick = () => { editing = row.id; $("title").value = row.title; $("body").value = row.body; $("title").focus(); };
        const remove = document.createElement("button"); remove.textContent = text.remove; remove.disabled = busy; let armed = false;
        remove.onclick = () => {
            if (!armed) { armed = true; remove.textContent = text.confirm; return; }
            void run(async (sdk, active) => { await sdk.remove(row.id); if (!active()) return; if (detailId && mineHref) { location.assign(mineHref); return; } if (editing === row.id) reset(); await load(sdk, active); });
        };
        actions.append(edit, remove); article.append(title, body, actions); return article;
    }));
    if (!rows.length) $("records").textContent = text.empty;
}
function reset() { editing = detailId; $("editor").reset(); }
async function load(sdk, active) {
    const rows = detailId ? [await sdk.get(detailId)] : await sdk.list();
    if (!active()) return;
    const paths = rows.map(row => "/mine/" + encodeURIComponent(row.id));
    const hrefs = await pageNavigation.hrefs(paths).catch(() => paths.map(() => null));
    if (!active()) return;
    render(rows, hrefs);
    if (editing === detailId && detailId && rows[0]) { $("title").value = rows[0].title; $("body").value = rows[0].body; }
}
async function run(action) {
    if (busy || !notes) return;
    const revision = generation, sdk = notes, active = () => revision === generation;
    busy = true; controls(); $("error").hidden = true;
    try { await action(sdk, active); }
    catch (error) { if (active()) { failure(error.status === 404 ? text.missing : text.failed); if (error.status === 401) { await auth?.getUser(); } } }
    finally { busy = false; controls(); }
}
$("editor").onsubmit = event => {
    event.preventDefault(); void run(async (sdk, active) => {
        const value = { title: $("title").value, body: $("body").value };
        if (editing) await sdk.update(editing, value); else await sdk.create(value);
        if (!active()) return; reset(); await load(sdk, active);
    });
};
$("new").onclick = () => { if (detailId && mineHref) location.assign(mineHref); else reset(); };
$("reload").onclick = () => void run(load);
$("signout").onclick = () => void run(async () => { const result = await auth.signOut(); if (result.error) throw new Error(result.error.message); });
const loader = createModuleLoader({ target: "browser" });
async function connect() {
    await host?.dispose(); host = undefined; currentShell = undefined; pending(); $("retry").hidden = true;
    try {
        const module = await loader.load(officialModule(bootstrap, "mosaic.auth"));
        host = module.createAuthShellHost({ realmKey, authCapability: authKey, restoreSiteSession: siteLogin,
            start: subject => startShell({ bootstrap, loader, host: {
                apiBaseUrl: new URL("/api", location.origin).href, subject,
                ...(officialModule(bootstrap, "mosaic.storage")?.enabled ? { storageArea: localStorage } : {}),
                httpPolicies: { [authKey]: { credentials: "same-origin" }, "app.mosaic-notes.personal": { credentials: "same-origin" } },
                capabilityOptions: { [authKey]: { realmKey }, "app.mosaic-notes.personal": { scope } },
            } }),
            onPending: pending,
            onError: () => { pending(); failure(text.unavailable); $("retry").hidden = false; },
            onReady: (shell, client) => {
                const state = client.getState();
                if (state.status !== "authenticated") {
                    pending(); $("editor").reset();
                    if (siteLogin) {
                        const signIn = $("site-signin");
                        $("status").textContent = zh ? "登录后查看你的私有笔记。" : "Sign in to view your private notes.";
                        signIn.hidden = false;
                        signIn.onclick = async () => {
                            const revision = generation;
                            signIn.disabled = true;
                            try {
                                const address = await pageNavigation.href(detailId ? "/mine/" + detailId : "/mine");
                                if (revision !== generation) return;
                                const destination = address && new URL(address, location.origin);
                                if (!destination || destination.origin !== location.origin) throw new Error("Notes entry unavailable");
                                client.signInAtSite(destination.pathname + "?" + new URLSearchParams({ lang: locale }));
                            } catch {
                                if (revision === generation) { signIn.disabled = false; failure(text.unavailable); }
                            }
                        };
                    } else {
                        location.replace(`/auth?redirect=${encodeURIComponent(location.pathname + location.search)}`);
                    }
                    return;
                }
                if (shell === currentShell && notes) return;
                if (shell !== currentShell) reset();
                currentShell = shell; auth = client; const revision = ++generation;
                void shell.getSdk("app.mosaic-notes.personal").then(async sdk => {
                    if (revision !== generation) return;
                    notes = sdk; $("private").hidden = false; $("status").textContent = text.ready; $("error").hidden = true; controls();
                    await run(load);
                }).catch(() => { if (revision === generation) { pending(); failure(text.unavailable); $("retry").hidden = false; } });
            },
        });
        await host.start();
    } catch { pending(); failure(text.unavailable); $("retry").hidden = false; }
}
$("retry").onclick = () => void connect();
window.addEventListener("pagehide", () => { pending(); void host?.dispose(); });
window.addEventListener("pageshow", event => { if (event.persisted) void connect(); });
void connect();
