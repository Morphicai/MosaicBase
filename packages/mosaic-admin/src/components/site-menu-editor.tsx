"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { parseSiteMenuItems, SITE_MENU_LIMIT, SITE_MENU_LINK_LIMIT, type SiteMenuItem } from "@mosaic-base/site-contract";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PublicTextInput } from "@/components/content-reference-field";

type Row = SiteMenuItem & { id: number };

export function SiteMenuEditor({ initial, revision, canWrite, locale, languages, entries, namedEntries = [] }: {
    entries: { key: string; pathPattern: string }[];
    namedEntries?: { key: string; id: number; name: string }[];
    initial: SiteMenuItem[];
    revision: number;
    canWrite: boolean;
    locale: string;
    languages: string[];
}) {
    const zh = locale === "zh-CN";
    const [rows, setRows] = useState<Row[]>(() => initial.map((item, id) => ({ ...item, id })));
    const [baseline, setBaseline] = useState(revision);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<"saved" | "invalid" | "conflict" | "failed">();
    const nextId = useRef(initial.length);
    const disabled = !canWrite || saving;

    function update(next: Row[]) {
        setRows(next);
        if (notice !== "conflict") setNotice(undefined);
    }

    function patch(id: number, fields: Partial<SiteMenuItem>) {
        update(rows.map(row => row.id === id ? { ...row, ...fields } : row));
    }

    function move(index: number, destination: number) {
        const next = [...rows];
        [next[index], next[destination]] = [next[destination], next[index]];
        update(next);
    }

    async function save(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (disabled || notice === "conflict") return;
        let items: SiteMenuItem[];
        try { items = parseSiteMenuItems(rows.map(({ id: _id, ...item }) => item)); }
        catch { setNotice("invalid"); return; }
        setSaving(true);
        setNotice(undefined);
        try {
            const response = await fetch("/api/site/menu", {
                method: "PUT", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ expectedRevision: baseline, items }),
                signal: AbortSignal.timeout(15000),
            });
            if (response.status === 409) { setNotice("conflict"); return; }
            if (!response.ok) { setNotice(response.status === 400 ? "invalid" : "failed"); return; }
            const saved: { revision: number; items: SiteMenuItem[] } = await response.json();
            setBaseline(saved.revision);
            setRows(rows.map(({ id }, index) => ({ ...saved.items[index], id })));
            setNotice("saved");
        } catch { setNotice("failed"); }
        finally { setSaving(false); }
    }

    const messages = {
        saved: zh ? "菜单已保存。" : "Menu saved.",
        invalid: zh ? "请为每项填写名称和有效链接，并检查链接是否重复。" : "Enter a name and a valid, unique link for each item.",
        conflict: zh ? "菜单已由其他管理员修改。重新载入后可继续编辑。" : "Another administrator changed the menu. Reload it to continue.",
        failed: zh ? "菜单暂时无法保存。" : "The menu could not be saved.",
    };

    return <form onSubmit={save} className="max-w-4xl space-y-4">
        {notice && <p role={notice === "saved" ? "status" : "alert"} className="text-sm">{messages[notice]}</p>}
        {notice === "conflict" && <Button type="button" variant="outline" onClick={() => window.location.reload()}>
            {zh ? "重新载入菜单" : "Reload menu"}
        </Button>}
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{zh ? "菜单为空。" : "The menu is empty."}</p>}
        <ol className="space-y-3">
            {rows.map((row, index) => {
                const nameId = "site-menu-name-" + row.id;
                const linkId = "site-menu-link-" + row.id;
                const reference = row.labelReference?.kind === "message"
                    ? { kind: "text" as const, parts: [row.labelReference] } : row.labelReference;
                return <li key={row.id} data-testid="site-menu-item"
                    className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                    <div className="min-w-0 space-y-2">
                        <Label htmlFor={nameId}>{zh ? "名称" : "Name"}</Label>
                        <PublicTextInput id={nameId} value={row.label} reference={reference}
                            onChange={(label, labelReference) => patch(row.id, { label, labelReference: labelReference ?? undefined })}
                            locale={locale} languages={languages} disabled={disabled} />
                    </div>
                    <div className="min-w-0 space-y-2">
                        <Label htmlFor={linkId}>{zh ? "链接" : "Link"}</Label>
                        <select aria-label={zh ? "链接目标" : "Link target"} className="w-full rounded-md border bg-background p-2 text-sm"
                            value={row.entry ? "entry:" + row.entry.id : row.zoneKey ?? ""} disabled={disabled}
                            onChange={event => {
                                const target = event.currentTarget.value;
                                if (target.startsWith("entry:")) {
                                    const page = namedEntries.find(entry => String(entry.id) === target.slice(6));
                                    if (page) patch(row.id, { zoneKey: undefined, entry: { zoneKey: page.key, id: page.id }, href: "/" });
                                    return;
                                }
                                const zoneKey = target || undefined;
                                const root = entries.find(entry => entry.key === zoneKey)?.pathPattern.replace(/\/\*$/, "");
                                patch(row.id, { zoneKey, entry: undefined, href: root || (row.entry ? "" : row.href) });
                            }}>
                            <option value="">{zh ? "原样打开" : "Literal URL"}</option>
                            {row.zoneKey && (!entries.some(entry => entry.key === row.zoneKey) ||
                                namedEntries.some(entry => entry.key === row.zoneKey)) &&
                                <option value={row.zoneKey}>{row.zoneKey} · {zh ? "原有绑定" : "Existing binding"}</option>}
                            {row.entry && !namedEntries.some(item => item.id === row.entry?.id) &&
                                <option disabled value={"entry:" + row.entry.id}>{row.entry.zoneKey} · {zh ? "已停用" : "Unavailable"}</option>}
                            {namedEntries.map(entry => <option key={entry.id} value={"entry:" + entry.id}>mosaic://{entry.name}</option>)}
                            {entries.filter(entry => entry.pathPattern !== "/*" && !namedEntries.some(item => item.key === entry.key)).map(entry =>
                                <option key={entry.key} value={entry.key}>{zh ? "全站入口" : "Preferred entry"} · {entry.pathPattern}</option>)}
                        </select>
                        {row.entry && <p className="text-xs text-muted-foreground">
                            {zh ? "填写从应用根开始的路径，例如 /orders。" : "Enter an application-relative path, such as /orders."}
                        </p>}
                        {row.zoneKey && <p className="text-xs text-muted-foreground">{zh ?
                            "填写应用的逻辑路径。发布后按首选入口生成链接，仅映射域应用不会开放主站路径。" : "Enter the logical path. Preferred links do not expose mapped-only pages on the primary site."}</p>}
                        <Input id={linkId} value={row.href} maxLength={SITE_MENU_LINK_LIMIT} placeholder="/marketing"
                            disabled={disabled} onChange={event => patch(row.id, { href: event.currentTarget.value })} />
                    </div>
                    <div className="flex items-start gap-1 sm:pt-6">
                        <Button type="button" variant="ghost" size="icon" aria-label={zh ? "上移" : "Move up"}
                            disabled={disabled || index === 0} onClick={() => move(index, index - 1)}><ArrowUp /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label={zh ? "下移" : "Move down"}
                            disabled={disabled || index === rows.length - 1} onClick={() => move(index, index + 1)}><ArrowDown /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label={zh ? "删除" : "Remove"}
                            disabled={disabled} onClick={() => update(rows.filter(item => item.id !== row.id))}><Trash2 /></Button>
                    </div>
                </li>;
            })}
        </ol>
        <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={disabled || rows.length >= SITE_MENU_LIMIT}
                onClick={() => update([...rows, { id: nextId.current++, label: "", href: "" }])}>
                <Plus />{zh ? "新增菜单项" : "Add item"}
            </Button>
            <Button type="submit" disabled={disabled || notice === "conflict"}>
                {saving ? (zh ? "正在保存" : "Saving") : (zh ? "保存菜单" : "Save menu")}
            </Button>
        </div>
    </form>;
}
