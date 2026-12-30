import { adminLabels, renderAdminRows } from "./admin-editor.mjs";
const escape = (value) =>
    String(value ?? "").replace(
        /[&<>"']/g,
        (char) =>
            ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
            }[char]),
    );
const style = `*{box-sizing:border-box}body{margin:0;font:15px/1.6 system-ui,sans-serif;color:#18181b;background:#fafafa}body.dark{color:#fafafa;background:#101010}main{max-width:900px;margin:0 auto;padding:32px 20px}h1{font-size:28px;line-height:1.25;margin:12px 0 24px}h2{font-size:20px;margin:0 0 8px}nav,.actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.actions{margin-top:16px}body.dark .muted{color:#a1a1aa}a{color:inherit}article,form{background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:24px;margin:20px 0}body.dark article,body.dark form{background:#171717;border-color:#303030}p{overflow-wrap:anywhere}article p{white-space:pre-wrap}input:not([type=checkbox]),textarea{font:inherit;display:block;width:100%;border:1px solid #d4d4d8;border-radius:6px;padding:8px 12px;color:inherit;background:transparent}textarea{min-height:120px;resize:vertical}label{display:block;margin:12px 0 6px;font-size:14px}button{font:inherit;border:1px solid #d4d4d8;border-radius:6px;padding:7px 12px;background:#fff;color:#18181b;cursor:pointer}button:disabled{opacity:.5;cursor:default}button[type=submit]{background:#18181b;color:white}body.dark button{background:#242424;color:white;border-color:#444}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #8172ee;outline-offset:2px}[role=alert]{color:#b91c1c}body.dark [role=alert]{color:#fca5a5}.muted{color:#71717a;font-size:14px}.record-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}dialog[data-notes-dialog]{width:min(26rem,calc(100vw - 2rem));max-height:calc(100dvh - 2rem);overflow:auto;background:inherit;color:inherit;border:1px solid #a1a1aa;border-radius:12px}dialog[data-notes-dialog]::backdrop{background:rgb(0 0 0 / 0.45)}`;
const head = (locale, title) =>
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(
        title,
    )}</title><style>${style}</style></head>`;
export function browserPolicy(homeHref) {
    // Restore only through the exact HTTPS identity center supplied by the base.
    const center = typeof homeHref === "string" && /^https:\/\/[^/?#]+\/$/.test(homeHref)
        ? new URL(homeHref).origin : null;
    return `default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'${center ? " " + center : ""}; base-uri 'none'; frame-ancestors 'self'`;
}
const link = (href, label) => href ? `<a href="${escape(href)}">${escape(label)}</a>` : "";
const localizedHref = (href, locale) => href ? href + "?locale=" + locale : null;
export function renderPublic({ locale, navigation, rows, site, labels }) {
    const zh = locale === "zh-CN";
    const title = labels.heading || (zh ? "应用笔记" : "Application notes");
    const brand = site?.name || "Mosaic Base";
    return `${head(locale, title)}<body><main><nav>${link(navigation.home, brand) || `<span>${escape(brand)}</span>`}
    ${link(localizedHref(navigation.root, "en-US"), "English")}${link(localizedHref(navigation.root, "zh-CN"), "中文")}
    ${link(navigation.docs, zh ? "文档" : "Documentation")}${link(localizedHref(navigation.mine, locale), zh ? "我的笔记" : "My notes")}</nav><h1>${escape(title)}</h1>${
        !site
            ? `<p role="alert">${
                  zh
                      ? "平台配置暂不可用，正在展示应用内容。"
                      : "Platform settings are unavailable. Application content remains accessible."
              }</p>`
            : ""
    }<p class="muted">${
        zh
            ? "内容由独立应用存储，通过基座入口发布。"
            : "Stored by an independent application and published through Mosaic Base."
    }</p>${
        rows.length
            ? rows
                  .map(
                      (row) =>
                          `<article data-note-id="${row.id}"><h2>${escape(
                              row.title,
                          )}</h2><p>${escape(row.body)}</p></article>`,
                  )
                  .join("")
            : `<p>${zh ? "尚无已发布笔记。" : "No published notes yet."}</p>`
    }</main></body></html>`;
}
export function renderPersonal({ locale, scope, realmKey, bootstrap, navigation, pagePrefix, rows, detailId, siteLogin }) {
    const zh = locale === "zh-CN";
    const state = JSON.stringify({ locale, scope, realmKey, bootstrap, detailId, navigation, siteLogin }).replace(/</g, "\\u003c");
    return `${head(locale, zh ? "我的笔记" : "My notes")}<body><main>
<nav>${link(navigation.home, zh ? "返回主站" : "Back to site")}
${link(localizedHref(navigation.root, locale), zh ? "公开笔记" : "Published notes")}
${link(localizedHref(navigation.mine, locale), zh ? "我的笔记" : "My notes")}
<a href="?locale=${zh ? "en-US" : "zh-CN"}">${zh ? "English" : "中文"}</a></nav>
<h1>${zh ? "我的笔记" : "My notes"}</h1><p class="muted">${zh ? "私有笔记仅对你可见，由独立应用保存。" : "Private notes belong to you and are stored by this application."}</p>
<p id="status" role="status">${zh ? "正在验证会话…" : "Verifying session…"}</p><p id="error" role="alert" hidden></p><button id="retry" hidden>${zh ? "重新连接" : "Reconnect"}</button>
<button id="site-signin" type="button" hidden>${zh ? "登录" : "Sign in"}</button>
<section id="private"${siteLogin ? " hidden" : ""}><form id="editor"><label for="title">${zh ? "标题" : "Title"}</label><input id="title" maxlength="160" required><label for="body">${zh ? "正文" : "Body"}</label><textarea id="body" maxlength="50000"></textarea><div class="actions"><button id="save" type="submit" disabled>${zh ? "保存笔记" : "Save note"}</button><button id="new" type="button" disabled>${zh ? "新建笔记" : "New note"}</button><button id="reload" type="button" disabled>${zh ? "重新读取" : "Reload"}</button><button id="signout" type="button" disabled>${zh ? "退出登录" : "Sign out"}</button></div></form>
<div id="records">${rows.map(row => `<article data-note-id="${row.id}"><h2>${escape(row.title)}</h2><p>${escape(row.body)}</p></article>`).join("")}</div></section>
<script id="notes-bootstrap" type="application/json">${state}</script><script defer src="${escape(pagePrefix)}/assets/notes.js"></script></main></body></html>`;
}
export function renderAdminContent({ locale, rows = [], account, prefix = "" }) {
    const t = adminLabels(locale);
    return `<main data-notes-admin lang="${locale}">
        <h1 id="${prefix}heading" data-field="heading">${t.heading}</h1>
        <p id="${prefix}context" data-field="context" class="muted">${escape(account ? account + " · " + locale : "")}</p>
        <p id="${prefix}status" data-field="status" role="status">${t.connecting}</p>
        <p id="${prefix}error" data-field="error" role="alert" hidden></p>
        <form id="${prefix}editor" data-field="editor">
            <label for="${prefix}title" data-field="title-label">${t.title}</label>
            <input id="${prefix}title" data-field="title" maxlength="160" required disabled>
            <label for="${prefix}body" data-field="body-label">${t.body}</label>
            <textarea id="${prefix}body" data-field="body" maxlength="50000" disabled></textarea>
            <label><input id="${prefix}published" data-field="published" type="checkbox" disabled><span data-field="published-label">${t.published}</span></label>
            <div class="actions">
                <button type="submit" data-field="save" disabled>${t.save}</button>
                <button type="button" data-field="cancel" disabled>${t.cancel}</button>
                <button type="button" data-field="reload" disabled>${t.reload}</button>
            </div>
        </form>
        <section data-field="records" aria-label="${t.heading}">${renderAdminRows(rows, locale, true)}</section>
    </main>`;
}

export function renderAdmin(clientEntry, selectedNote) {
    return `${head("en-US", "Notes administration")}
    <body>${renderAdminContent({ locale: "en-US" })}
    <script src="./admin-embed.js"></script>
    <script type="module">
        import { mountNotesEditor } from "./_esmapp/assets/${clientEntry}";
        const root = document.querySelector("[data-notes-admin]");
        try {
            let context = await MosaicAdminEmbed.init({ baseOrigin: new URL(document.baseURI).origin, timeoutMs: 10000 });
            const editor = mountNotesEditor(root, {
                context: () => ({ ready: true, account: context.user.account, locale: context.locale, theme: context.theme }),
                async request(path, method = "GET", body) {
                    const response = await fetch("./api/" + path, { method, credentials: "omit", signal: AbortSignal.timeout(15000),
                        headers: { Authorization: "Bearer " + context.token, ...(body ? { "Content-Type": "application/json" } : {}) },
                        ...(body ? { body: JSON.stringify(body) } : {}) });
                    if (!response.ok) throw Object.assign(new Error("Notes request failed"), { status: response.status });
                    return response.json();
                },
            });
            function update() {
                document.body.classList.toggle("dark", context.theme === "dark");
                document.documentElement.lang = context.locale || "en-US";
                editor.render();
            }
            MosaicAdminEmbed.onTokenRefresh(token => { context = { ...context, token }; });
            MosaicAdminEmbed.onContextChange(value => { context = { ...context, ...value }; update(); });
            update();
            await editor.read();
            editor.select(${JSON.stringify(selectedNote)});
        } catch {
            const error = root.querySelector('[role="alert"]');
            error.hidden = false;
            error.textContent = "Operation failed. Try again.";
        }
    </script></body></html>`;
}
