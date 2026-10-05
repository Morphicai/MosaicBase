"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
    Badge,
    Button,
    Card,
    Dialog,
    DialogContent,
    DialogTitle,
    DialogDescription,
    Input,
    Label,
    Notice,
    Select,
    Textarea,
} from "@optimus/design-system";
import { ArrowLeft, ImagePlus } from "lucide-react";
import { api } from "../lib/browser";
import { type Article, type Category, publicMediaUrl } from "../lib/content";
import RichTextEditor from "./RichTextEditor";
import MediaLibrary from "./MediaLibrary";
import { useAdminLanguage } from "../lib/i18n/client";
import { resolveMessage } from "../lib/i18n";

export default function ArticleEditor({
    article,
    categories,
    languages,
    defaultLanguage,
    initialLanguage,
    initialTranslationGroup,
    canWrite,
    canReadMedia,
    canWriteMedia,
}: {
    article?: Article;
    categories: Category[];
    /** 站点声明的启用语言；语言选择器只列这些。 */
    languages: string[];
    defaultLanguage: string;
    /** 「新增译文」入口带入的目标语言，仅新建时生效。 */
    initialLanguage?: string;
    /** 「新增译文」入口带入的译文组，仅新建时生效。 */
    initialTranslationGroup?: string;
    canWrite: boolean;
    canReadMedia: boolean;
    canWriteMedia: boolean;
}) {
    const router = useRouter();
    const { language, t } = useAdminLanguage();
    const version = article?.currentVersion;
    const [form, setForm] = useState({
        // 已存在的文章保持它自己的语言；新建时取站点默认语言。语言只在创建时
        // 决定归属，之后不能改——改了会与 slug 的语言内唯一性冲突。
        language: article?.language || initialLanguage || defaultLanguage,
        title: version?.title || "",
        slug: version?.publicationMeta.slug || "",
        categoryId: String(
            version?.publicationMeta.categoryId || categories[0]?.id || "",
        ),
        summary: version?.summary || "",
        seoTitle: version?.seoTitle || "",
        seoDescription: version?.seoDescription || "",
        seoKeywords: version?.seoKeywords || "",
    });
    const [content, setContent] = useState(version?.content || ""),
        [covers, setCovers] = useState(version?.coverImages || []);
    const [saved, setSaved] = useState(article),
        [dirty, setDirty] = useState(false),
        [busy, setBusy] = useState(false),
        [error, setError] = useState(""),
        [message, setMessage] = useState("");
    const [picker, setPicker] = useState<"body" | "cover" | null>(null);
    const [imageAlt, setImageAlt] = useState("");
    const insertImage = useRef<(url: string, alt?: string) => void>(() => {});
    useEffect(() => {
        if (!dirty) return;
        const leave = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        const navigate = (event: MouseEvent) => {
            const link = (event.target as HTMLElement).closest("a");
            if (
                link &&
                link.target !== "_blank" &&
                !event.metaKey &&
                !event.ctrlKey &&
                !window.confirm(t("article.confirm.leave"))
            ) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        window.addEventListener("beforeunload", leave);
        document.addEventListener("click", navigate, true);
        return () => {
            window.removeEventListener("beforeunload", leave);
            document.removeEventListener("click", navigate, true);
        };
    }, [dirty]);
    function field(name: keyof typeof form, value: string) {
        setForm((prev) => ({ ...prev, [name]: value }));
        setDirty(true);
        setMessage("");
    }
    async function save() {
        setBusy(true);
        setError("");
        setMessage("");
        try {
            const payload = {
                ...form,
                categoryId: Number(form.categoryId),
                content,
                coverImages: covers,
                // 只有新建时才提交译文组：已存在的文章用编辑接口，它的译文组
                // 不可变（改了会让组内同语言出现两篇，被唯一约束拒绝）。
                ...(!saved && initialTranslationGroup
                    ? { translationGroup: initialTranslationGroup }
                    : {}),
            };
            const result = await api<Article>(
                saved ? `/core/article/${saved.id}` : "/core/article",
                {
                    method: saved ? "PUT" : "POST",
                    body: JSON.stringify(payload),
                    preservePage: true,
                },
            );
            setSaved(result);
            setDirty(false);
            setMessage("$article.saved.draft");
            if (!saved) router.replace(`/content/${result.id}`);
            return result;
        } catch (e) {
            setError((e as Error).message);
            return undefined;
        } finally {
            setBusy(false);
        }
    }
    async function publish() {
        const current = dirty || !saved ? await save() : saved;
        if (!current) return;
        setBusy(true);
        setError("");
        try {
            const result = await api<Article>(
                `/core/article/${current.id}/publish`,
                { method: "POST", preservePage: true },
            );
            setSaved(result);
            setMessage("$article.saved.published");
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function withdraw() {
        if (!saved || !window.confirm(t("article.confirm.withdraw")))
            return;
        setBusy(true);
        setError("");
        try {
            setSaved(
                await api<Article>(`/core/article/${saved.id}/archive`, {
                    method: "POST",
                    preservePage: true,
                }),
            );
            setMessage("$article.saved.withdrawn");
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    if (!canWrite)
        return (
            <div className="max-w-3xl">
                <Link href="/content" className="text-sm text-muted-foreground">
                    {t("article.action.back")}
                </Link>
                <h1 className="mt-5 text-3xl font-bold">{version?.title}</h1>
                <p className="mt-3 text-muted-foreground">
                    {t("article.preview.badge")}
                </p>
                <article
                    className="article-prose mt-8"
                    dangerouslySetInnerHTML={{ __html: version?.content || "" }}
                />
            </div>
        );
    return (
        <div className="max-w-6xl">
            <Link
                href="/content"
                className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
            >
                <ArrowLeft className="size-4" aria-hidden />
                {t("article.action.back")}
            </Link>
            <div className="my-6 flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold">
                        {saved ? t("article.title.edit") : t("article.title.new")}
                    </h1>
                    <p className="mt-2 text-sm text-muted-foreground">
                        {t("article.subtitle.text")}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Badge
                        tone={
                            saved?.status === "published"
                                ? "positive"
                                : "neutral"
                        }
                    >
                        {saved?.status === "published"
                            ? t("content.status.published")
                            : saved?.status === "archived"
                            ? t("content.status.archived")
                            : t("content.status.draft")}
                    </Badge>
                    <Badge>{dirty ? t("article.state.dirty") : t("article.state.saved")}</Badge>
                </div>
            </div>
            {error && (
                <Notice role="alert" className="mb-5">
                    {resolveMessage(error, language)} {t("article.error.kept")}
                    <a
                        href="/login"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 underline"
                    >
                        {t("article.error.signin")}
                    </a>
                </Notice>
            )}
            {message && (
                <Notice role="status" className="mb-5">
                    {resolveMessage(message, language)}
                </Notice>
            )}
            {!categories.length && (
                <Notice className="mb-5">
                    {t("content.nocategory.lead")}
                    <Link href="/categories" className="ml-1 underline">
                        {t("content.nocategory.action")}
                    </Link>
                    {t("content.nocategory.tail")}
                </Notice>
            )}
            <fieldset
                disabled={busy}
                className="m-0 grid min-w-0 gap-8 border-0 p-0 xl:grid-cols-[minmax(0,1fr)_280px]"
            >
                <div className="min-w-0 space-y-6">
                    <div>
                        <Label htmlFor="article-title">{t("article.label.title")}</Label>
                        <Input
                            id="article-title"
                            value={form.title}
                            maxLength={200}
                            onChange={(e) => field("title", e.target.value)}
                            placeholder={t("article.placeholder.title")}
                        />
                    </div>
                    <div>
                        <Label htmlFor="article-summary">{t("article.label.summary")}</Label>
                        <Textarea
                            id="article-summary"
                            value={form.summary}
                            onChange={(e) => field("summary", e.target.value)}
                            rows={3}
                            placeholder={t("article.placeholder.summary")}
                        />
                    </div>
                    <div>
                        <div className="mb-2 flex items-center justify-between">
                            <Label>{t("article.label.body")}</Label>
                            {canReadMedia && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setPicker("body")}
                                >
                                    <ImagePlus aria-hidden />
                                    {t("article.image.insert")}
                                </Button>
                            )}
                        </div>
                        <RichTextEditor
                            disabled={busy}
                            initialHtml={version?.content || ""}
                            onChange={(html) => {
                                setContent(html);
                                setDirty(true);
                            }}
                            onReady={(insert) => {
                                insertImage.current = insert;
                            }}
                        />
                    </div>
                </div>
                <aside className="space-y-6 border-t border-border pt-6 xl:border-l xl:border-t-0 xl:pl-7 xl:pt-0">
                    <div>
                        <Label htmlFor="article-slug">{t("article.label.slug")}</Label>
                        <Input
                            id="article-slug"
                            value={form.slug}
                            maxLength={200}
                            onChange={(e) => field("slug", e.target.value)}
                            placeholder="my-first-post"
                        />
                        <p className="mt-2 text-xs text-muted-foreground">
                            {t("article.slug.hint")}
                        </p>
                    </div>
                    <div>
                        <Label htmlFor="article-category">{t("article.label.category")}</Label>
                        <Select
                            id="article-category"
                            value={form.categoryId}
                            onChange={(e) =>
                                field("categoryId", e.target.value)
                            }
                        >
                            {categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name}
                                </option>
                            ))}
                        </Select>
                    </div>
                    <div>
                        <Label>{t("article.label.covers")}</Label>
                        {covers.map((url, i) => (
                            <div className="mt-2" key={url}>
                                <img
                                    src={url}
                                    alt={form.title || t("article.cover.alt", { index: i + 1 })}
                                    className="aspect-[16/9] w-full rounded-md object-cover"
                                />
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                        setCovers(
                                            covers.filter(
                                                (_, index) => index !== i,
                                            ),
                                        );
                                        setDirty(true);
                                    }}
                                >
                                    {t("article.cover.remove")}
                                </Button>
                            </div>
                        ))}
                        {canReadMedia && (
                            <Button
                                variant="outline"
                                className="mt-2 w-full"
                                onClick={() => setPicker("cover")}
                            >
                                {t("article.cover.choose")}
                            </Button>
                        )}
                    </div>
                    <details>
                        <summary className="cursor-pointer text-sm font-semibold">
                            {t("article.seo.legend")}
                        </summary>
                        <div className="mt-4 space-y-4">
                            <div>
                                <Label htmlFor="seo-title">{t("article.label.seotitle")}</Label>
                                <Input
                                    id="seo-title"
                                    value={form.seoTitle}
                                    maxLength={200}
                                    onChange={(e) =>
                                        field("seoTitle", e.target.value)
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="seo-description">
                                    {t("article.label.seodesc")}
                                </Label>
                                <Textarea
                                    id="seo-description"
                                    value={form.seoDescription}
                                    maxLength={500}
                                    onChange={(e) =>
                                        field("seoDescription", e.target.value)
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="seo-keywords">{t("article.label.seokeys")}</Label>
                                <Input
                                    id="seo-keywords"
                                    value={form.seoKeywords}
                                    maxLength={500}
                                    onChange={(e) =>
                                        field("seoKeywords", e.target.value)
                                    }
                                />
                            </div>
                        </div>
                    </details>
                    <div className="mt-6 space-y-4 border-t border-border pt-6">
                        <div>
                            <Label htmlFor="article-language">{t("article.language.label")}</Label>
                            {saved ? (
                                <>
                                    <Input
                                        id="article-language"
                                        value={saved.language}
                                        readOnly
                                        disabled
                                    />
                                    <p className="mt-2 text-xs text-muted-foreground">
                                        {t("article.language.locked")}
                                    </p>
                                </>
                            ) : (
                                <>
                                    <Select
                                        id="article-language"
                                        value={form.language}
                                        onChange={(e) =>
                                            field("language", e.target.value)
                                        }
                                    >
                                        {languages.map((code) => (
                                            <option key={code} value={code}>
                                                {code}
                                                {code === defaultLanguage
                                                    ? t("article.language.default")
                                                    : ""}
                                            </option>
                                        ))}
                                    </Select>
                                    <p className="mt-2 text-xs text-muted-foreground">
                                        {t("article.language.hint")}
                                    </p>
                                </>
                            )}
                        </div>
                        {saved && (
                            <div>
                                <h2 className="text-sm font-semibold">
                                    {t("article.group.title")}
                                </h2>
                                <p className="mt-2 break-all text-xs text-muted-foreground">
                                    {saved.translationGroup}
                                </p>
                                <div className="mt-3 flex flex-wrap gap-2">
                                    {languages
                                        .filter(
                                            (code) => code !== saved.language,
                                        )
                                        .map((code) => (
                                            <Button
                                                key={code}
                                                asChild
                                                variant="outline"
                                                size="sm"
                                            >
                                                <Link
                                                    href={`/content/new?translationGroup=${encodeURIComponent(
                                                        saved.translationGroup,
                                                    )}&language=${encodeURIComponent(code)}`}
                                                >
                                                    {t("article.group.add", { language: code })}
                                                </Link>
                                            </Button>
                                        ))}
                                </div>
                                <p className="mt-2 text-xs text-muted-foreground">
                                    {t("article.group.hint")}
                                </p>
                            </div>
                        )}
                    </div>
                </aside>
            </fieldset>
            <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-border pt-6">
                <Button
                    variant="outline"
                    disabled={busy || !categories.length}
                    onClick={() => void save()}
                >
                    {busy ? t("article.action.busy") : t("article.action.save")}
                </Button>
                {saved && (
                    <Button asChild variant="ghost">
                        <Link
                            href={`/content/${saved.id}/preview`}
                            target="_blank"
                        >
                            {t("article.action.preview")}
                        </Link>
                    </Button>
                )}
                <Button
                    disabled={
                        busy || !form.slug || !form.title || !categories.length
                    }
                    onClick={() => void publish()}
                >
                    {t("article.action.publish")}
                </Button>
                {saved?.status === "published" && (
                    <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void withdraw()}
                    >
                        {t("article.action.withdraw")}
                    </Button>
                )}
            </div>
            <Dialog
                open={picker !== null}
                onOpenChange={(open) => {
                    if (!open) setPicker(null);
                }}
            >
                <DialogContent className="max-h-[85dvh] max-w-4xl overflow-y-auto">
                    <DialogTitle>
                        {t("article.image.choose", { kind: picker === "cover" ? t("article.image.cover") : t("article.image.body") })}
                    </DialogTitle>
                    <DialogDescription>
                        {t("article.image.dialog.note")}
                    </DialogDescription>
                    <div className="my-4">
                        <Label htmlFor="image-alt">{t("article.image.alt.label")}</Label>
                        <Input
                            id="image-alt"
                            value={imageAlt}
                            onChange={(e) => setImageAlt(e.target.value)}
                            placeholder={t("article.placeholder.imagealt")}
                        />
                    </div>
                    <MediaLibrary
                        canWrite={canWriteMedia}
                        onSelect={(file) => {
                            const url = publicMediaUrl(file);
                            if (picker === "body")
                                insertImage.current(url, imageAlt);
                            else {
                                setCovers([...covers, url]);
                                setDirty(true);
                            }
                            setPicker(null);
                        }}
                    />
                </DialogContent>
            </Dialog>
        </div>
    );
}
