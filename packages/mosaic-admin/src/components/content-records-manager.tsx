"use client";
import { referenceSummary } from "@/lib/content-references";
import { isContentReference } from "@/lib/content-references";

import { useId, useState } from "react";
import { Archive, Eye, EyeOff, Loader2, Pencil, Plus, Search } from "lucide-react";
import { ContentFeedback, contentNotice, type ContentNotice } from "@/components/content-feedback";
import { contentRequest, type ContentFailure } from "@/components/content-request";
import { ContentRecordEditor } from "@/components/content-record-editor";
import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WorkspaceSectionHeading } from "@/components/workspace-presentation";
import type { SiteLanguages } from "@/lib/contracts";
import { CONTENT_RECORD_STATES, contentLabel, contentScopePath, type ContentRecordEditorState, type ContentRecordPage, type ContentRecordState, type ContentRecordView, type ContentScope } from "@/lib/content-models-contract";

const PAGE_SIZE = 20;
const ALL = "__all__";

/** 列表的读取条件：状态、字段筛选和页码。翻页靠游标栈，`cursors[index]` 是取第 index 页用的游标。 */
type Query = { state: ContentRecordState; filters: Record<string, string>; index: number };

type Props = {
    scope: ContentScope;
    modelKey: string;
    /** 定义里声明的列表列（字段键）。 */
    listColumns: string[];
    initial: ContentRecordPage;
    languages: SiteLanguages;
    canWrite: boolean;
    /** 页面用查询参数预先打开的编辑器（新建或编辑某条记录），让深链接与首屏渲染一致。 */
    initialEditor?: ContentRecordEditorState;
};

export function ContentRecordsManager({ scope, modelKey, listColumns, initial, languages, canWrite, initialEditor = null }: Props) {
    const text = useInterfaceText();
    const locale = useInterfaceLocale();
    const uid = useId();
    const target = `${contentScopePath(scope)}/models/${encodeURIComponent(modelKey)}/records`;
    const fields = new Map(initial.model.fields.map(field => [field.key, field] as const));
    const filterable = initial.model.fields.filter(field => field.filterable);

    const [data, setData] = useState(initial);
    const [query, setQuery] = useState<Query>({ state: "visible", filters: {}, index: 0 });
    const [cursors, setCursors] = useState<(string | null)[]>([null]);
    const [draft, setDraft] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<ContentFailure | null>(null);
    const [notice, setNotice] = useState<ContentNotice>(null);
    const [editor, setEditor] = useState<ContentRecordEditorState>(initialEditor);
    const [archive, setArchive] = useState<ContentRecordView | null>(null);

    async function load(next: Query): Promise<void> {
        setBusy(true);
        setFailure(null);
        const params = new URLSearchParams({ state: next.state, limit: String(PAGE_SIZE) });
        for (const [key, value] of Object.entries(next.filters)) if (value) params.set(key, value);
        const cursor = cursors[next.index];
        if (cursor) params.set("cursor", cursor);
        try {
            const page = await contentRequest<ContentRecordPage>(`${target}?${params}`);
            setData(page);
            setQuery(next);
            setCursors(stack => [...stack.slice(0, next.index + 1), page.nextCursor]);
        } catch (error) {
            const failure = error as ContentFailure;
            if (failure.code === "CONTENT_CURSOR_INVALID" && next.index > 0) {
                // 游标随生效定义变化而失效：回到第一页重新筛选。
                setCursors([null]);
                setBusy(false);
                await load({ ...next, index: 0 });
                return;
            }
            setFailure(failure);
        } finally {
            setBusy(false);
        }
    }

    async function run(path: string, method: string, body: unknown, done: ContentNotice): Promise<void> {
        setBusy(true);
        setFailure(null);
        setNotice(null);
        try {
            await contentRequest(path, method, body);
            setNotice(done);
            await load(query);
        } catch (error) {
            setFailure(error as ContentFailure);
        } finally {
            setBusy(false);
        }
    }

    function apply(event: React.FormEvent) {
        event.preventDefault();
        setCursors([null]);
        void load({ state: query.state, filters: { ...draft }, index: 0 });
    }

    function clear() {
        setDraft({});
        setCursors([null]);
        void load({ state: "visible", filters: {}, index: 0 });
    }

    function cell(record: ContentRecordView, key: string): string {
        const field = fields.get(key);
        const raw = field?.localized
            ? record.values.localized[locale]?.[key] ?? record.values.localized[languages.defaultLanguage]?.[key] ?? Object.values(record.values.localized)[0]?.[key]
            : record.values.shared[key];
        if (raw === undefined || raw === null || raw === "") return text("admin.content.records.emptycell");
        if (isContentReference(raw)) return referenceSummary(raw);
        if (field?.type === "boolean") return raw === true || raw === "true" ? text("admin.content.editor.yes") : text("admin.content.editor.no");
        if (field?.type === "select") return contentLabel(field.options?.find(option => option.key === raw)?.label ?? {}, locale);
        return String(raw);
    }

    const stateLabel = (record: ContentRecordView) => record.archived ? "archived" : record.visible ? "visible" : "hidden";

    return (
        <div className="space-y-6">
            {editor && (
                <Card>
                    {/* 只有读取权限的账号也能打开一条记录看全部字段：编辑器按 canWrite 变成只读，不出现保存按钮。 */}
                    <WorkspaceSectionHeading
                        title={text(editor.mode === "create" ? "admin.content.records.new" : canWrite ? "admin.content.records.edit" : "admin.content.records.view", { key: editor.mode === "edit" ? editor.record.recordKey : "" })}
                        actions={canWrite ? undefined : (
                            <Button type="button" variant="ghost" size="sm" onClick={() => setEditor(null)}>{text("admin.content.records.close")}</Button>
                        )}
                    />
                    <CardContent>
                        <ContentRecordEditor
                            scope={scope}
                            model={data.model}
                            record={editor.mode === "edit" ? editor.record : null}
                            languages={languages}
                            canWrite={canWrite}
                            onSaved={result => {
                                setEditor(null);
                                setNotice(contentNotice(`admin.content.editor.${result.outcome}`));
                                void load(query);
                            }}
                        />
                    </CardContent>
                </Card>
            )}

            <Card>
                <CardHeader className="space-y-4">
                    <form onSubmit={apply} className="flex flex-wrap items-end gap-3">
                        <div className="space-y-2">
                            <Label htmlFor={`${uid}-state`}>{text("admin.content.records.state")}</Label>
                            <Select value={query.state} onValueChange={value => setQuery({ ...query, state: value as ContentRecordState })}>
                                <SelectTrigger id={`${uid}-state`} className="w-44"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {CONTENT_RECORD_STATES.map(state => <SelectItem key={state} value={state}>{text(`admin.content.records.state.${state}`)}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        {filterable.map(field => (
                            <div key={field.key} className="space-y-2">
                                <Label htmlFor={`${uid}-${field.key}`}>{contentLabel(field.label, locale)}</Label>
                                <Select value={draft[field.key] || ALL} onValueChange={value => setDraft({ ...draft, [field.key]: value === ALL ? "" : value })}>
                                    <SelectTrigger id={`${uid}-${field.key}`} className="w-48"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={ALL}>{text("admin.content.records.any")}</SelectItem>
                                        {(field.options ?? []).map(option => <SelectItem key={option.key} value={option.key}>{contentLabel(option.label, locale)}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </div>
                        ))}
                        <Button type="submit" variant="outline" size="sm" disabled={busy}>{text("admin.content.records.apply")}</Button>
                        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={clear}>{text("admin.content.records.clear")}</Button>
                        {canWrite && (
                            <Button type="button" size="sm" className="ml-auto" disabled={busy} onClick={() => setEditor({ mode: "create" })}>
                                <Plus />
                                {text("admin.content.records.new")}
                            </Button>
                        )}
                    </form>
                    <ContentFeedback notice={notice} failure={failure} reload={() => void load(query)} />
                </CardHeader>
                <CardContent className="space-y-4">
                    {data.items.length === 0 ? (
                        <EmptyState icon={<Search />} title={text("admin.content.records.empty")} />
                    ) : (
                        <Table scrollLabel={text("admin.content.records.tablelabel")}>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>{text("admin.content.records.key")}</TableHead>
                                    {listColumns.map(column => <TableHead key={column}>{fields.has(column) ? contentLabel(fields.get(column)!.label, locale) : column}</TableHead>)}
                                    <TableHead>{text("admin.content.records.revision")}</TableHead>
                                    <TableHead>{text("admin.content.records.statecol")}</TableHead>
                                    <TableHead className="text-right">{text(canWrite ? "admin.content.records.actions" : "admin.content.records.viewcol")}</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.items.map(record => {
                                    const state = stateLabel(record);
                                    return (
                                        <TableRow key={record.recordKey}>
                                            <TableCell className="font-mono text-xs">{record.recordKey}</TableCell>
                                            {listColumns.map(column => <TableCell key={column} className="max-w-72 truncate">{cell(record, column)}</TableCell>)}
                                            <TableCell>{record.revision}</TableCell>
                                            <TableCell>
                                                <Badge variant={state === "visible" ? "default" : state === "hidden" ? "secondary" : "outline"}>{text(`admin.content.records.state.${state}`)}</Badge>
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex justify-end gap-1">
                                                    {!record.archived && (
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="icon-sm"
                                                            aria-label={text(canWrite ? "admin.content.records.edit" : "admin.content.records.view", { key: record.recordKey })}
                                                            onClick={() => setEditor({ mode: "edit", record })}
                                                        >
                                                            {canWrite ? <Pencil /> : <Eye />}
                                                        </Button>
                                                    )}
                                                    {canWrite && !record.archived && (
                                                        <>
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                size="icon-sm"
                                                                aria-label={text(record.visible ? "admin.content.records.hide" : "admin.content.records.show", { key: record.recordKey })}
                                                                disabled={busy}
                                                                onClick={() => void run(
                                                                    `${target}/${encodeURIComponent(record.recordKey)}/visibility`,
                                                                    "PATCH",
                                                                    { visible: !record.visible, expectedRevision: record.revision },
                                                                    contentNotice(record.visible ? "admin.content.records.hidden" : "admin.content.records.shown"),
                                                                )}
                                                            >
                                                                {record.visible ? <EyeOff /> : <Eye />}
                                                            </Button>
                                                            <Button type="button" variant="ghost" size="icon-sm" aria-label={text("admin.content.records.archive", { key: record.recordKey })} disabled={busy} onClick={() => setArchive(record)}>
                                                                <Archive />
                                                            </Button>
                                                        </>
                                                    )}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    );
                                })}
                            </TableBody>
                        </Table>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="text-sm text-muted-foreground">{text("admin.content.records.page", { page: query.index + 1, count: data.items.length })}</span>
                        <div className="flex gap-2">
                            <Button type="button" variant="outline" size="sm" disabled={busy || query.index === 0} onClick={() => void load({ ...query, index: query.index - 1 })}>{text("admin.content.records.prev")}</Button>
                            <Button type="button" variant="outline" size="sm" disabled={busy || !data.nextCursor} onClick={() => void load({ ...query, index: query.index + 1 })}>
                                {busy ? <Loader2 className="animate-spin" /> : null}
                                {text("admin.content.records.next")}
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>

            <AlertDialog open={archive !== null} onOpenChange={open => !open && setArchive(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{text("admin.content.records.archive")}</AlertDialogTitle>
                        <AlertDialogDescription>{text("admin.content.records.archiveconfirm", { key: archive?.recordKey ?? "" })}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{text("admin.ui.cancel")}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                const record = archive;
                                setArchive(null);
                                if (!record) return;
                                if (editor?.mode === "edit" && editor.record.recordKey === record.recordKey) setEditor(null);
                                void run(`${target}/${encodeURIComponent(record.recordKey)}`, "DELETE", { expectedRevision: record.revision }, contentNotice("admin.content.records.archiveddone"));
                            }}
                        >
                            {text("admin.common.continue")}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
