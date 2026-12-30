"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { parseSiteMenuItems, SITE_MENU_LIMIT, SITE_MENU_LINK_LIMIT, type SiteMenuItem } from "@mosaic-base/site-contract";
import { rebasePortalPath } from "@mosaic-base/common/dist/utils/portal-origin";
import { parseRoutePattern, routeStaticRoot } from "@mosaic-base/common/dist/utils/route-pattern";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PublicTextInput } from "@/components/content-reference-field";

type Row = SiteMenuItem & { id: number };
export type SiteMenuPageEntry = { key: string; id: number; pathPattern: string; name?: string };

export function SiteMenuEditor({ initial, revision, canWrite, locale, languages, pageEntries = [] }: {
    pageEntries?: SiteMenuPageEntry[];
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
                            value={row.entry ? "entry:" + row.entry.id : row.zoneKey ? "legacy" : ""} disabled={disabled}
                            onChange={event => {
                                const target = event.currentTarget.value;
                                if (!target) {
                                    patch(row.id, { zoneKey: undefined, entry: undefined, href: row.entry ? "" : row.href });
                                    return;
                                }
                                const page = pageEntries.find(entry => "entry:" + entry.id === target);
                                if (!page) return;
                                const pattern = row.zoneKey === page.key ? parseRoutePattern(page.pathPattern) : null;
                                const suffix = pattern ? rebasePortalPath(row.href, routeStaticRoot(pattern), "/") : null;
                                patch(row.id, { zoneKey: undefined, entry: { zoneKey: page.key, id: page.id }, href: suffix ?? "/" });
                            }}>
                            <option value="">{zh ? "原样打开" : "Literal URL"}</option>
                            {row.zoneKey && <option disabled value="legacy">{row.zoneKey} · {zh ? "待核对" : "Review required"}</option>}
                            {row.entry && !pageEntries.some(item => item.id === row.entry?.id) &&
                                <option disabled value={"entry:" + row.entry.id}>{row.entry.zoneKey} · {zh ? "不可用" : "Unavailable"}</option>}
                            {pageEntries.map(entry => <option key={entry.id} value={"entry:" + entry.id}>
                                {entry.name ? "mosaic://" + entry.name : entry.key + " · " + entry.pathPattern}
                            </option>)}
                        </select>
                        {row.entry && <p className="text-xs text-muted-foreground">
                            {zh ? "填写从应用根开始的路径，例如 /orders。" : "Enter an application-relative path, such as /orders."}
                        </p>}
                        {row.zoneKey && <p className="text-xs text-muted-foreground">
                            {zh ? "旧绑定缺少入口 ID，暂不公开。核对原应用后重新选择入口并确认路径。" :
                                "This binding has no entry ID and is hidden. Verify the original app, reselect its entry and check the path."}
                        </p>}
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
