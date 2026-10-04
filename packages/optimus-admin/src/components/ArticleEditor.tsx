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

export default function ArticleEditor({
    article,
    categories,
    canWrite,
    canReadMedia,
    canWriteMedia,
}: {
    article?: Article;
    categories: Category[];
    canWrite: boolean;
    canReadMedia: boolean;
    canWriteMedia: boolean;
}) {
    const router = useRouter();
    const version = article?.currentVersion;
    const [form, setForm] = useState({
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
                !window.confirm("有未保存的修改，确定离开？")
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
            setMessage("草稿已保存，访客继续查看已发布版本。");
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
            setMessage("已发布，访客现在可以读取这个版本。");
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function withdraw() {
        if (!saved || !window.confirm("撤下后，访客将无法访问这篇文章。继续？"))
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
            setMessage("文章已撤下，编辑内容仍保留。");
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
                    ← 返回内容
                </Link>
                <h1 className="mt-5 text-3xl font-bold">{version?.title}</h1>
                <p className="mt-3 text-muted-foreground">
                    授权预览 · 当前保存版本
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
                返回内容
            </Link>
            <div className="my-6 flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold">
                        {saved ? "编辑文章" : "新建文章"}
                    </h1>
                    <p className="mt-2 text-sm text-muted-foreground">
                        保存草稿不会改变已发布内容。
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
                            ? "已发布"
                            : saved?.status === "archived"
                            ? "已撤下"
                            : "草稿"}
                    </Badge>
                    <Badge>{dirty ? "未保存" : "已保存"}</Badge>
                </div>
            </div>
            {error && (
                <Notice role="alert" className="mb-5">
                    {error} 编辑内容已保留。
                    <a
                        href="/login"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 underline"
                    >
                        在新窗口登录
                    </a>
                </Notice>
            )}
            {message && (
                <Notice role="status" className="mb-5">
                    {message}
                </Notice>
            )}
            {!categories.length && (
                <Notice className="mb-5">
                    请先
                    <Link href="/categories" className="ml-1 underline">
                        创建一个分类
                    </Link>
                    。
                </Notice>
            )}
            <fieldset
                disabled={busy}
                className="m-0 grid min-w-0 gap-8 border-0 p-0 xl:grid-cols-[minmax(0,1fr)_280px]"
            >
                <div className="min-w-0 space-y-6">
                    <div>
                        <Label htmlFor="article-title">标题</Label>
                        <Input
                            id="article-title"
                            value={form.title}
                            maxLength={200}
                            onChange={(e) => field("title", e.target.value)}
                            placeholder="给文章一个明确的标题"
                        />
                    </div>
                    <div>
                        <Label htmlFor="article-summary">摘要</Label>
                        <Textarea
                            id="article-summary"
                            value={form.summary}
                            onChange={(e) => field("summary", e.target.value)}
                            rows={3}
                            placeholder="一两句话概括这篇文章"
                        />
                    </div>
                    <div>
                        <div className="mb-2 flex items-center justify-between">
                            <Label>正文</Label>
                            {canReadMedia && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setPicker("body")}
                                >
                                    <ImagePlus aria-hidden />
                                    插入图片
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
                        <Label htmlFor="article-slug">URL 标识</Label>
                        <Input
                            id="article-slug"
                            value={form.slug}
                            maxLength={200}
                            onChange={(e) => field("slug", e.target.value)}
                            placeholder="my-first-post"
                        />
                        <p className="mt-2 text-xs text-muted-foreground">
                            小写字母、数字与连字符，发布前必填。
                        </p>
                    </div>
                    <div>
                        <Label htmlFor="article-category">分类</Label>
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
                        <Label>封面图片</Label>
                        {covers.map((url, i) => (
                            <div className="mt-2" key={url}>
                                <img
                                    src={url}
                                    alt={form.title || `封面 ${i + 1}`}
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
                                    移除封面
                                </Button>
                            </div>
                        ))}
                        {canReadMedia && (
                            <Button
                                variant="outline"
                                className="mt-2 w-full"
                                onClick={() => setPicker("cover")}
                            >
                                选择封面
                            </Button>
                        )}
                    </div>
                    <details>
                        <summary className="cursor-pointer text-sm font-semibold">
                            搜索引擎信息
                        </summary>
                        <div className="mt-4 space-y-4">
                            <div>
                                <Label htmlFor="seo-title">SEO 标题</Label>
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
                                    SEO 描述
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
                                <Label htmlFor="seo-keywords">关键词</Label>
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
                </aside>
            </fieldset>
            <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-border pt-6">
                <Button
                    variant="outline"
                    disabled={busy || !categories.length}
                    onClick={() => void save()}
                >
                    {busy ? "处理中…" : "保存草稿"}
                </Button>
                {saved && (
                    <Button asChild variant="ghost">
                        <Link
                            href={`/content/${saved.id}/preview`}
                            target="_blank"
                        >
                            预览保存版本
                        </Link>
                    </Button>
                )}
                <Button
                    disabled={
                        busy || !form.slug || !form.title || !categories.length
                    }
                    onClick={() => void publish()}
                >
                    发布文章
                </Button>
                {saved?.status === "published" && (
                    <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void withdraw()}
                    >
                        撤下文章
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
                        选择{picker === "cover" ? "封面" : "正文"}图片
                    </DialogTitle>
                    <DialogDescription>
                        公开图片可用于访客阅读的文章。
                    </DialogDescription>
                    <div className="my-4">
                        <Label htmlFor="image-alt">图片描述（替代文本）</Label>
                        <Input
                            id="image-alt"
                            value={imageAlt}
                            onChange={(e) => setImageAlt(e.target.value)}
                            placeholder="描述图片内容，帮助无法看到图片的读者"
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
