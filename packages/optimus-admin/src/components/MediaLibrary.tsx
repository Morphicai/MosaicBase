"use client";
import { useEffect, useState } from "react";
import { Badge, Button, Input, Label, Notice } from "@optimus/design-system";
import { ImagePlus, LockKeyhole } from "lucide-react";
import { api } from "../lib/browser";
import { useAdminLanguage } from "../lib/i18n/client";
import { resolveMessage } from "../lib/i18n";
import { mediaPreviewUrl, type Media } from "../lib/content";

export default function MediaLibrary({
    canWrite,
    onSelect,
}: {
    canWrite: boolean;
    onSelect?: (file: Media) => void;
}) {
    const { t } = useAdminLanguage();
    const [files, setFiles] = useState<Media[]>([]),
        [total, setTotal] = useState(0),
        [page, setPage] = useState(1);
    const [busy, setBusy] = useState(false),
        [error, setError] = useState("");
    const [visibility, setVisibility] = useState<"public" | "private">(
        onSelect ? "public" : "private",
    );
    const [loading, setLoading] = useState(true);
    async function load(currentPage: number) {
        setLoading(true);
        try {
            const data = await api<{ list: Media[]; total: number }>(
                `/core/files/list?page=${currentPage}&size=24`,
                { preservePage: true },
            );
            setFiles(data.list);
            setTotal(data.total);
            setError("");
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setLoading(false);
        }
    }
    useEffect(() => {
        void load(page);
    }, [page]);
    async function upload(file?: File) {
        if (!file) return;
        setBusy(true);
        setError("");
        try {
            const form = new FormData();
            form.set("file", file);
            form.set("business", "article-content");
            form.set("accessType", visibility);
            form.set("needThumbnail", "false");
            await api("/core/files/upload", {
                method: "POST",
                body: form,
                preservePage: true,
            });
            if (page !== 1) setPage(1);
            else await load(1);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function remove(file: Media) {
        if (!window.confirm(t("media.confirm.delete")))
            return;
        setBusy(true);
        try {
            await api(`/core/files/${file.id}`, {
                method: "DELETE",
                preservePage: true,
            });
            await load(page);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    const shown = onSelect
        ? files.filter(
              (f) => f.accessType === "public" && f.type.startsWith("image/"),
          )
        : files;
    return (
        <div>
            {canWrite && (
                <div className="mb-6 flex flex-wrap items-end gap-4 border-b border-border pb-6">
                    <div>
                        <Label htmlFor="media-visibility">{t("media.upload.visibility")}</Label>
                        <select
                            id="media-visibility"
                            className="h-11 rounded-md border border-input bg-card px-3"
                            value={visibility}
                            disabled={busy}
                            onChange={(e) =>
                                setVisibility(
                                    e.target.value as "public" | "private",
                                )
                            }
                        >
                            <option value="private">{t("media.visibility.private")}</option>
                            <option value="public">{t("media.visibility.public")}</option>
                        </select>
                    </div>
                    <div className="min-w-0 flex-1">
                        <Label htmlFor="media-upload">{t("media.upload.label")}</Label>
                        <Input
                            id="media-upload"
                            type="file"
                            accept="image/png,image/jpeg,image/gif,image/webp"
                            disabled={busy}
                            onChange={(e) => {
                                void upload(e.target.files?.[0]);
                                e.target.value = "";
                            }}
                        />
                    </div>
                    <p className="w-full text-xs text-muted-foreground">
                        {t("media.upload.hint")}
                    </p>
                </div>
            )}
            {error && (
                <Notice role="alert" className="mb-5">
                    {error}{" "}
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void load(page)}
                    >
                        {t("media.retry.list")}
                    </Button>
                </Notice>
            )}
            <p
                aria-live="polite"
                className="mb-4 text-sm text-muted-foreground"
            >
                {busy
                    ? t("media.state.processing")
                    : loading
                    ? t("media.state.loading")
                    : onSelect
                    ? t("media.pick.hint")
                    : t("media.summary.count", { total })}
            </p>
            {shown.length ? (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
                    {shown.map((file) => (
                        <div
                            key={file.id}
                            role="group"
                            aria-label={t("media.file.aria", { id: file.id })}
                            className="min-w-0 overflow-hidden rounded-lg border border-border bg-card"
                        >
                            <div className="flex aspect-[4/3] items-center justify-center bg-muted">
                                {file.type.startsWith("image/") &&
                                file.accessType === "public" ? (
                                    <img
                                        src={mediaPreviewUrl(file)}
                                        alt={t("media.file.aria", { id: file.id })}
                                        className="size-full object-contain"
                                    />
                                ) : (
                                    <LockKeyhole
                                        className="size-6 text-muted-foreground"
                                        aria-label={t("media.private.aria")}
                                    />
                                )}
                            </div>
                            <div className="p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-sm font-semibold">
                                        #{file.id}
                                    </span>
                                    <Badge>
                                        {file.accessType === "public"
                                            ? t("media.access.public")
                                            : t("media.access.private")}
                                    </Badge>
                                </div>
                                <p className="mt-2 truncate text-xs text-muted-foreground">
                                    {file.type} · {Math.ceil(file.size / 1024)}{" "}
                                    KB
                                </p>
                                {onSelect ? (
                                    <Button
                                        className="mt-3 w-full"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => onSelect(file)}
                                    >
                                        {t("media.action.use")}
                                    </Button>
                                ) : (
                                    canWrite && (
                                        <Button
                                            className="mt-3"
                                            variant="ghost"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() => void remove(file)}
                                        >
                                            {t("media.action.delete")}
                                        </Button>
                                    )
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                !loading && (
                    <div className="py-14 text-center">
                        <ImagePlus
                            className="mx-auto mb-4 size-6 text-muted-foreground"
                            aria-hidden
                        />
                        <h2 className="font-semibold">
                            {onSelect
                                ? t("media.empty.public")
                                : t("media.empty.all")}
                        </h2>
                        <p className="mt-2 text-sm text-muted-foreground">
                            {t("media.empty.hint")}
                        </p>
                    </div>
                )
            )}
            <div className="mt-6 flex justify-end gap-3">
                <Button
                    variant="ghost"
                    size="sm"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage(page - 1)}
                >
                    {t("media.pager.previous")}
                </Button>
                <span className="self-center text-sm">{page}</span>
                <Button
                    variant="ghost"
                    size="sm"
                    disabled={page * 24 >= total || loading}
                    onClick={() => setPage(page + 1)}
                >
                    {t("media.pager.next")}
                </Button>
            </div>
        </div>
    );
}
