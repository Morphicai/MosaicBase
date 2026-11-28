"use client";

import { useId, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock, Plus, Save, Search, Trash2 } from "lucide-react";
import { ContentFeedback, contentNotice, type ContentNotice } from "@/components/content-feedback";
import { ContentModelDefinitionEditor } from "@/components/content-model-definition-editor";
import { contentRequest, type ContentFailure } from "@/components/content-request";
import { useInterfaceText } from "@/components/providers";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WorkspaceSectionHeading } from "@/components/workspace-presentation";
import { readModelDraft } from "@/lib/content-model-draft";
import type { SiteLanguages } from "@/lib/contracts";
import {
    contentScopePath,
    type ContentAccessMode,
    type ContentGrantAction,
    type ContentGrantRow,
    type ContentGrantSubjectType,
    type ContentModelDefinition,
    type ContentModelView,
    type ContentScope,
} from "@/lib/content-models-contract";

const MODEL_ACTIONS: ContentGrantAction[] = ["read", "write"];
const SCOPE_ACTIONS: ContentGrantAction[] = ["define", "manage"];

type Props = {
    scope: ContentScope;
    model: ContentModelView;
    languages: SiteLanguages;
    /** 当前主体能看到的授权（含整个作用域的授权）。为空表示读取失败。 */
    grants: ContentGrantRow[] | null;
    canDefine: boolean;
    canActivate: boolean;
    canGrant: boolean;
    /** 首屏打开的分区：`definition` 或 `access`（页面从查询参数带入）。 */
    initialTab?: "definition" | "access";
};

function Fact({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="space-y-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium break-words">{value}</dd>
        </div>
    );
}

/**
 * 一个内容模型的管理面：候选定义、启用与停用、公开范围、适用权限。
 * 每次提交都带上页面拿到的候选版本：候选已被别人改动时 Core 拒绝，这里提示重新加载，不悄悄覆盖。
 */
export function ContentModelManager({ scope, model, languages, grants, canDefine, canActivate, canGrant, initialTab = "definition" }: Props) {
    const text = useInterfaceText();
    const router = useRouter();
    const uid = useId();
    const scopePath = contentScopePath(scope);
    const modelPath = `${scopePath}/models/${encodeURIComponent(model.modelKey)}`;
    const serialize = (value: ContentModelDefinition | null) => JSON.stringify(value, null, 2);

    const [tab, setTab] = useState<"definition" | "access">(initialTab);
    const [candidateText, setCandidateText] = useState(() => serialize(model.candidate));
    const [seenCandidate, setSeenCandidate] = useState(model.candidateRevision);
    const [access, setAccess] = useState({ isPublic: model.isPublic, accessMode: model.accessMode });
    const [seenAccess, setSeenAccess] = useState(`${model.isPublic}:${model.accessMode}`);
    const [rows, setRows] = useState<ContentGrantRow[] | null>(grants);
    const [seenGrants, setSeenGrants] = useState(grants);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<ContentFailure | null>(null);
    const [notice, setNotice] = useState<ContentNotice>(null);
    const [deactivating, setDeactivating] = useState(false);
    const [revoking, setRevoking] = useState<ContentGrantRow | null>(null);
    const [level, setLevel] = useState<"model" | "scope">("model");
    const [subjectType, setSubjectType] = useState<ContentGrantSubjectType>("role");
    const [subjectId, setSubjectId] = useState("");
    const [actions, setActions] = useState<ContentGrantAction[]>([]);

    // 页面重新取数后跟随新的候选版本、公开设置与授权，同时保留刚显示的结果提示。
    if (seenCandidate !== model.candidateRevision) {
        setSeenCandidate(model.candidateRevision);
        setCandidateText(serialize(model.candidate));
    }
    if (seenAccess !== `${model.isPublic}:${model.accessMode}`) {
        setSeenAccess(`${model.isPublic}:${model.accessMode}`);
        setAccess({ isPublic: model.isPublic, accessMode: model.accessMode });
    }
    if (seenGrants !== grants) {
        setSeenGrants(grants);
        setRows(grants);
    }

    const candidateDirty = candidateText !== serialize(model.candidate);
    const accessDirty = access.isPublic !== model.isPublic || access.accessMode !== model.accessMode;
    const activatable = model.candidate !== null && (model.status !== "active" || model.candidateDiffers);
    // 站内模型的授权方式是「继承内容权限」时，记录权限不按模型分配，Core 会拒绝保存授权。
    const grantsLocked = scope.kind === "site" && model.accessMode !== "explicit";
    const available = level === "scope" ? SCOPE_ACTIONS : MODEL_ACTIONS;

    async function perform(work: () => Promise<void>, done: () => void, refresh: boolean): Promise<void> {
        setBusy(true);
        setFailure(null);
        setNotice(null);
        try {
            await work();
            done();
            if (refresh) router.refresh();
        } catch (error) {
            setFailure(error as ContentFailure);
        } finally {
            setBusy(false);
        }
    }

    function saveCandidate() {
        const parsed = readModelDraft(candidateText);
        if (!parsed) {
            setNotice(null);
            setFailure({ code: "CONTENT_DEFINITION_INVALID", fields: {}, reason: text("admin.content.models.invalidjson") });
            return;
        }
        void perform(
            () => contentRequest(`${modelPath}/candidate`, "PUT", { expectedCandidateRevision: model.candidateRevision, definition: parsed }).then(() => undefined),
            () => setNotice(contentNotice("admin.content.definition.saved")),
            true,
        );
    }

    function activate() {
        if (!model.candidate) return;
        void perform(
            async () => {
                const result = await contentRequest<ContentModelView>(`${modelPath}/activate`, "POST", { expectedCandidateRevision: model.candidateRevision });
                setNotice(contentNotice("admin.content.definition.activated", { revision: result.definitionRevision }));
            },
            () => undefined,
            true,
        );
    }

    function deactivate() {
        setDeactivating(false);
        void perform(
            () => contentRequest(`${modelPath}/deactivate`, "POST", {}).then(() => undefined),
            () => setNotice(contentNotice("admin.content.definition.deactivated")),
            true,
        );
    }

    function saveAccess() {
        void perform(
            () => contentRequest(`${modelPath}/access`, "PUT", scope.kind === "site" ? access : { isPublic: access.isPublic }).then(() => undefined),
            () => setNotice(contentNotice("admin.content.access.saved")),
            true,
        );
    }

    function addGrant(event: React.FormEvent) {
        event.preventDefault();
        void perform(
            async () => {
                const next = await contentRequest<ContentGrantRow[]>(`${scopePath}/grants`, "PUT", {
                    modelKey: level === "scope" ? "" : model.modelKey,
                    subjectType,
                    subjectId: subjectId.trim(),
                    actions,
                });
                setRows(next);
                setSubjectId("");
                setActions([]);
                setNotice(contentNotice("admin.content.grants.added"));
            },
            () => undefined,
            false,
        );
    }

    function revoke() {
        const row = revoking;
        setRevoking(null);
        if (!row) return;
        void perform(
            async () => {
                const next = await contentRequest<ContentGrantRow[]>(`${scopePath}/grants/${row.id}?modelKey=${encodeURIComponent(model.modelKey)}`, "DELETE", {});
                setRows(next);
                setNotice(contentNotice("admin.content.grants.revoked"));
            },
            () => undefined,
            false,
        );
    }

    function reload() {
        setFailure(null);
        router.refresh();
    }

    const feedback = <ContentFeedback notice={notice} failure={failure} reload={reload} />;

    return (
        <Tabs value={tab} onValueChange={value => setTab(value === "access" ? "access" : "definition")}>
            <TabsList className="h-auto flex-wrap">
                <TabsTrigger value="definition">{text("admin.content.tab.definition")}</TabsTrigger>
                <TabsTrigger value="access">{text("admin.content.tab.access")}</TabsTrigger>
            </TabsList>

            <TabsContent value="definition" className="mt-4 space-y-6">
                <Card>
                    <WorkspaceSectionHeading title={text("admin.content.definition.heading")} description={text("admin.content.definition.description")} />
                    <CardContent className="space-y-5">
                        <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
                            <Fact label={text("admin.content.definition.status")} value={text(`admin.content.status.${model.status}`)} />
                            <Fact label={text("admin.content.definition.revision")} value={String(model.definitionRevision)} />
                            <Fact label={text("admin.content.definition.candidate")} value={String(model.candidateRevision)} />
                            <Fact label={text("admin.content.definition.kind")} value={text(`admin.content.kind.${model.kind}`)} />
                        </dl>
                        {model.active && model.candidateDiffers && <p className="text-sm text-muted-foreground">{text("admin.content.definition.pending")}</p>}
                        {!model.active && <p className="text-sm text-muted-foreground">{text("admin.content.definition.neveractive")}</p>}
                        {canDefine && model.active && <p className="text-sm text-muted-foreground">{text("admin.content.definition.candidatehint")}</p>}
                        <ContentModelDefinitionEditor source={candidateText} onChange={setCandidateText} languages={languages}
                            jsonLabel={text("admin.content.definition.candidatelabel")} modelKey={model.modelKey} readOnly={!canDefine} busy={busy} />
                        {canDefine || canActivate ? (
                            <div className="flex flex-wrap items-center gap-3">
                                {canDefine && (
                                    <Button type="button" size="sm" disabled={busy || !candidateDirty} onClick={saveCandidate}>
                                        {busy ? <Loader2 className="animate-spin" /> : <Save />}
                                        {text("admin.content.definition.save")}
                                    </Button>
                                )}
                                {canActivate && (
                                    <Button type="button" size="sm" disabled={busy || !activatable || candidateDirty} onClick={activate}>
                                        {text("admin.content.definition.activate")}
                                    </Button>
                                )}
                                {canActivate && model.status === "active" && (
                                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDeactivating(true)}>
                                        {text("admin.content.definition.deactivate")}
                                    </Button>
                                )}
                            </div>
                        ) : <p className="text-sm text-muted-foreground">{text("admin.content.definition.readonly")}</p>}
                        {feedback}
                    </CardContent>
                </Card>
            </TabsContent>

            <TabsContent value="access" className="mt-4 space-y-6">
                {feedback}
                {canActivate && (
                    <Card>
                        <WorkspaceSectionHeading
                            title={text("admin.content.access.heading")}
                            description={text(scope.kind === "site" ? "admin.content.access.description" : "admin.content.access.appdescription")}
                        />
                        <CardContent className="space-y-5">
                            <div className="flex items-start gap-3">
                                <Checkbox
                                    id={`${uid}-public`}
                                    className="mt-0.5"
                                    checked={access.isPublic}
                                    disabled={busy}
                                    onCheckedChange={value => setAccess({ ...access, isPublic: value === true })}
                                />
                                <div className="space-y-1">
                                    <Label htmlFor={`${uid}-public`}>{text("admin.content.access.public")}</Label>
                                    <p className="text-xs text-muted-foreground">{text("admin.content.access.publichint")}</p>
                                </div>
                            </div>
                            {scope.kind === "site" && (
                                <div className="max-w-md space-y-2">
                                    <Label htmlFor={`${uid}-mode`}>{text("admin.content.access.mode")}</Label>
                                    <Select value={access.accessMode} onValueChange={value => setAccess({ ...access, accessMode: value as ContentAccessMode })} disabled={busy}>
                                        <SelectTrigger id={`${uid}-mode`} className="w-full"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="inherit">{text("admin.content.access.mode.inherit")}</SelectItem>
                                            <SelectItem value="explicit">{text("admin.content.access.mode.explicit")}</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <p className="text-xs text-muted-foreground">{text("admin.content.access.modehint")}</p>
                                </div>
                            )}
                            <Button type="button" size="sm" disabled={busy || !accessDirty} onClick={saveAccess}>
                                {busy ? <Loader2 className="animate-spin" /> : <Save />}
                                {text("admin.content.access.save")}
                            </Button>
                        </CardContent>
                    </Card>
                )}

                {!canGrant ? (
                    <Card>
                        <CardContent>
                            <EmptyState compact icon={<Lock />} title={text("admin.content.grants.notallowed")} />
                        </CardContent>
                    </Card>
                ) : rows ? (
                    <Card>
                        <WorkspaceSectionHeading title={text("admin.content.grants.heading")} description={text("admin.content.grants.description")} />
                        <CardContent className="space-y-5">
                            {grantsLocked && <p className="text-sm text-muted-foreground">{text("admin.content.grants.inherithint")}</p>}
                            <div className="min-w-0 rounded-md border">
                                <Table scrollLabel={text("admin.content.grants.heading")}>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>{text("admin.content.grants.applies")}</TableHead>
                                            <TableHead>{text("admin.content.grants.subjecttype")}</TableHead>
                                            <TableHead>{text("admin.content.grants.subject")}</TableHead>
                                            <TableHead>{text("admin.content.grants.action")}</TableHead>
                                            <TableHead className="text-right">{text("admin.content.grants.revoke")}</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {rows.length === 0 ? (
                                            <TableRow>
                                                <TableCell colSpan={5} className="text-sm text-muted-foreground">{text("admin.content.grants.empty")}</TableCell>
                                            </TableRow>
                                        ) : rows.map(row => (
                                            <TableRow key={row.id}>
                                                <TableCell>{row.modelKey === "" ? text("admin.content.grants.level.scope") : text("admin.content.grants.level.model")}</TableCell>
                                                <TableCell>{text(`admin.content.grants.subjecttype.${row.subjectType}`)}</TableCell>
                                                <TableCell className="font-mono text-xs">{row.subjectId}</TableCell>
                                                <TableCell>
                                                    <div className="flex flex-wrap gap-1">
                                                        {row.actions.map(action => <Badge key={action} variant="secondary">{text(`admin.content.grant.${action}`)}</Badge>)}
                                                    </div>
                                                </TableCell>
                                                <TableCell>
                                                    <div className="flex justify-end">
                                                        <Button type="button" variant="ghost" size="icon-sm" aria-label={text("admin.content.grants.revoke")} disabled={busy} onClick={() => setRevoking(row)}>
                                                            <Trash2 />
                                                        </Button>
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                            <form onSubmit={addGrant} className="space-y-3 border-t pt-5">
                                {scope.kind === "app" && (
                                    <div className="space-y-2">
                                        <Label htmlFor={`${uid}-level`}>{text("admin.content.grants.applies")}</Label>
                                        <Select value={level} onValueChange={value => { setLevel(value as "model" | "scope"); setActions([]); }} disabled={busy}>
                                            <SelectTrigger id={`${uid}-level`} className="w-56"><SelectValue /></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="model">{text("admin.content.grants.level.model")}</SelectItem>
                                                <SelectItem value="scope">{text("admin.content.grants.level.scope")}</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                )}
                                <div className="flex flex-wrap items-end gap-3">
                                    <div className="space-y-2">
                                        <Label htmlFor={`${uid}-subjectType`}>{text("admin.content.grants.subjecttype")}</Label>
                                        <Select value={subjectType} onValueChange={value => setSubjectType(value as ContentGrantSubjectType)} disabled={busy}>
                                            <SelectTrigger id={`${uid}-subjectType`} className="w-40"><SelectValue /></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="role">{text("admin.content.grants.subjecttype.role")}</SelectItem>
                                                <SelectItem value="user">{text("admin.content.grants.subjecttype.user")}</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor={`${uid}-subjectId`}>{text("admin.content.grants.subject")}</Label>
                                        <Input id={`${uid}-subjectId`} value={subjectId} onChange={event => setSubjectId(event.target.value)} maxLength={64} disabled={busy} required />
                                    </div>
                                    <div className="space-y-2">
                                        <span className="text-sm font-medium">{text("admin.content.grants.action")}</span>
                                        <div className="flex h-9 flex-wrap gap-4">
                                            {available.map(action => (
                                                <label key={action} className="flex items-center gap-2 text-sm">
                                                    <Checkbox
                                                        checked={actions.includes(action)}
                                                        aria-label={text(`admin.content.grant.${action}`)}
                                                        disabled={busy}
                                                        onCheckedChange={value => setActions(value === true ? [...actions, action] : actions.filter(item => item !== action))}
                                                    />
                                                    {text(`admin.content.grant.${action}`)}
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                    <Button type="submit" size="sm" disabled={busy || grantsLocked || actions.length === 0}>
                                        {busy ? <Loader2 className="animate-spin" /> : <Plus />}
                                        {text("admin.content.grants.add")}
                                    </Button>
                                </div>
                                <p className="text-xs text-muted-foreground">{text("admin.content.grants.subjecthint")}</p>
                            </form>
                        </CardContent>
                    </Card>
                ) : (
                    <Card>
                        <CardContent>
                            <EmptyState compact icon={<Search />} title={text("admin.content.grants.loadfailed")} />
                        </CardContent>
                    </Card>
                )}
            </TabsContent>

            <AlertDialog open={deactivating} onOpenChange={open => !open && setDeactivating(false)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{text("admin.content.definition.deactivate")}</AlertDialogTitle>
                        <AlertDialogDescription>{text("admin.content.definition.deactivateconfirm", { key: model.modelKey })}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{text("admin.ui.cancel")}</AlertDialogCancel>
                        <AlertDialogAction onClick={deactivate}>{text("admin.common.continue")}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={revoking !== null} onOpenChange={open => !open && setRevoking(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{text("admin.content.grants.revoke")}</AlertDialogTitle>
                        <AlertDialogDescription>{text("admin.content.grants.revokeconfirm", { subject: revoking?.subjectId ?? "" })}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{text("admin.ui.cancel")}</AlertDialogCancel>
                        <AlertDialogAction onClick={revoke}>{text("admin.common.continue")}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Tabs>
    );
}

