const labels = {
    "en-US": {
        heading: "Notes", title: "Title", body: "Body", published: "Published", draft: "Draft",
        save: "Save note", cancel: "New note", reload: "Reload", edit: "Edit", remove: "Delete",
        confirm: "Confirm delete", close: "Cancel", connected: "Connected", connecting: "Connecting…",
        failed: "Operation failed. Try again.", denied: "Permission denied.",
    },
    "zh-CN": {
        heading: "笔记管理", title: "标题", body: "正文", published: "已发布", draft: "草稿",
        save: "保存笔记", cancel: "新建笔记", reload: "重新读取", edit: "编辑", remove: "删除",
        confirm: "确认删除", close: "取消", connected: "已连接", connecting: "正在连接…",
        failed: "操作失败，请重试。", denied: "没有此操作的权限。",
    },
};
export const adminLabels = locale => labels[locale] ?? labels["en-US"];

export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function renderAdminRows(rows, locale, disabled) {
    const t = adminLabels(locale);
    const locked = disabled ? "disabled" : "";
    return rows.map(row => `<article data-note-id="${escapeHtml(row.id)}">
        <div class="record-head"><h2>${escapeHtml(row.title)}</h2><span>${row.published ? t.published : t.draft}</span></div>
        <p>${escapeHtml(row.body)}</p>
        <div class="actions">
            <button type="button" data-action="edit" ${locked}>${t.edit}</button>
            <button type="button" data-action="delete" ${locked}>${t.remove}</button>
        </div>
    </article>`).join("");
}

export function mountNotesEditor(root, { request, context, initial, selection, overlayRoot = root }) {
    const lifetime = new AbortController();
    const read = key => root.querySelector(`[data-field="${key}"]`);
    const form = read("editor"), title = read("title"), body = read("body"), published = read("published");
    const actions = read("records");
    const dialog = root.ownerDocument.createElement("dialog");
    dialog.dataset.notesDialog = "";
    dialog.innerHTML = '<form method="dialog"><p></p><div class="actions"><button value="cancel"></button><button value="delete"></button></div></form>';
    const [dismiss, confirm] = dialog.querySelectorAll("button");
    overlayRoot.append(dialog);
    let pendingDelete = null;
    let rows = initial?.items ?? [], canWrite = initial?.canWrite === true;
    let busy = false, failure = null, editing = null;

    const locale = () => context().locale;
    const listen = (element, event, callback) => element.addEventListener(event, callback, { signal: lifetime.signal });
    function render() {
        const current = context(), t = adminLabels(current.locale);
        root.lang = current.locale;
        root.classList.toggle("dark", current.theme === "dark");
        read("context").textContent = [current.account, current.locale].filter(Boolean).join(" · ");
        for (const field of ["heading", "title-label", "body-label", "published-label", "save", "cancel", "reload"])
            read(field).textContent = t[field.replace("-label", "")];
        read("status").textContent = current.ready ? t.connected : t.connecting;
        read("error").hidden = !failure;
        read("error").textContent = failure ? t[failure] : "";
        for (const element of form.elements)
            element.disabled = busy || !current.ready || (element.dataset.field !== "reload" && !canWrite);
        actions.innerHTML = renderAdminRows(rows, current.locale, busy || !canWrite);
        dismiss.textContent = t.close;
        confirm.textContent = t.confirm;
        dialog.setAttribute("aria-label", t.confirm);
    }
    function select(id, focus = false) {
        const row = rows.find(item => String(item.id) === id);
        editing = row?.id ?? null;
        title.value = row?.title ?? "";
        body.value = row?.body ?? "";
        published.checked = row?.published ?? false;
        if (focus) title.focus();
    }
    function changeSelection(id, focus = false) {
        selection?.set(id);
        select(id, focus);
    }
    const subscribe = selection?.subscribe(() => {
        const id = selection.get();
        if (id !== (editing === null ? null : String(editing))) select(id);
    });
    async function load() {
        const result = await request("notes");
        rows = result.items;
        canWrite = result.canWrite === true;
    }
    async function run(action) {
        if (busy || lifetime.signal.aborted) return;
        busy = true;
        failure = null;
        render();
        try { await action(); }
        catch (error) { failure = error.status === 403 ? "denied" : "failed"; }
        finally {
            busy = false;
            if (!lifetime.signal.aborted) render();
        }
    }
    listen(form, "submit", event => {
        event.preventDefault();
        void run(async () => {
            await request(editing ? `notes/${editing}` : "notes", editing ? "PUT" : "POST",
                { title: title.value, body: body.value, published: published.checked });
            changeSelection(null);
            await load();
        });
    });
    listen(read("cancel"), "click", () => {
        changeSelection(null, true);
        failure = null;
        render();
    });
    listen(read("reload"), "click", () => void run(load));
    listen(actions, "click", event => {
        const button = event.target.closest("button[data-action]");
        const id = button?.closest("[data-note-id]")?.dataset.noteId;
        if (!id || !rows.some(row => String(row.id) === id)) return;
        if (button.dataset.action === "edit") return changeSelection(id, true);
        if (button.dataset.action === "delete" && canWrite && !busy) {
            pendingDelete = id;
            dialog.querySelector("p").textContent = rows.find(row => String(row.id) === id).title;
            dialog.returnValue = "cancel";
            dialog.showModal();
        }
    });
    listen(dialog, "close", () => {
        const id = pendingDelete;
        pendingDelete = null;
        if (dialog.returnValue !== "delete" || id === null) return;
        void run(async () => {
            await request(`notes/${id}`, "DELETE");
            if (String(editing) === id) changeSelection(null);
            await load();
        }).then(() => read("reload").focus());
    });
    if (selection) select(selection.get());
    render();
    return {
        render,
        read: () => run(load),
        select,
        dispose() { lifetime.abort(); dialog.close(); dialog.remove(); subscribe?.(); },
    };
}

export function activate(workspace) {
    const { root, snapshot, location, navigate } = workspace;
    const editor = mountNotesEditor(root.querySelector("[data-notes-admin]"), {
        initial: snapshot,
        overlayRoot: workspace.overlayRoot,
        request: (path, method = "GET", body) => workspace.requestJSON(path, {
            method,
            ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
        }),
        context: () => ({ ready: true, account: snapshot.account, locale: snapshot.locale, theme: workspace.getHostContext()?.theme }),
        selection: {
            get: () => new URLSearchParams(location.getSnapshot().search).get("note"),
            subscribe: listener => location.subscribe(listener),
            set(id) {
                const current = location.getSnapshot();
                const query = new URLSearchParams(current.search);
                if (id === null) query.delete("note");
                else query.set("note", id);
                if (query.toString() !== new URLSearchParams(current.search).toString())
                    navigate({ ...current, search: query.size ? "?" + query : "" });
            },
        },
    });
    const unsubscribe = workspace.subscribeHostContext(editor.render);
    return { ready: Promise.resolve(), dispose() { unsubscribe(); editor.dispose(); } };
}
