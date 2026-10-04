"use client";

import { useState } from "react";
import {
    FileText,
    Plus,
    Search,
    Check,
    Moon,
    Sun,
    ArrowUpRight,
    Settings2,
} from "lucide-react";
import {
    Badge,
    BrandMark,
    Button,
    Card,
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogTitle,
    DialogTrigger,
    Input,
    Label,
    Notice,
    Select,
    Table,
    Textarea,
    useTheme,
} from "@optimus/design-system";
import { AuthMethodIcon } from "@optimus/auth-ui";
import type { AuthMethod } from "@optimus/auth-sdk";

const initial = [
    {
        id: 1,
        title: "把内容与身份，留在自己的平台",
        category: "产品更新",
        status: "published",
        date: "2026-10-04",
    },
    {
        id: 2,
        title: "从第一篇文章开始，建立自己的官网",
        category: "指南",
        status: "draft",
        date: "2026-10-03",
    },
    {
        id: 3,
        title: "Working in the open: a practical publishing guide",
        category: "指南",
        status: "draft",
        date: "2026-10-02",
    },
];
const methods: AuthMethod[] = ["google", "github", "microsoft"].map(
    (slug, index) => ({
        connectionKey: "preview-" + slug,
        kind: "oauth2",
        slug,
        name:
            slug === "microsoft"
                ? "Microsoft"
                : slug === "github"
                ? "GitHub"
                : "Google",
        icon: slug,
        mode: "redirect",
        displayOrder: index,
    }),
);

export default function DesignPreview() {
    const [articles, setArticles] = useState(initial);
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const [title, setTitle] = useState("");
    const [notice, setNotice] = useState("");
    const { resolvedTheme, setTheme } = useTheme();
    const shown = articles.filter((article) =>
        article.title.toLowerCase().includes(query.toLowerCase()),
    );
    const save = (event: React.FormEvent) => {
        event.preventDefault();
        setArticles([
            {
                id: Date.now(),
                title: title.trim(),
                category: "产品更新",
                status: "draft",
                date: "今天",
            },
            ...articles,
        ]);
        setTitle("");
        setOpen(false);
        setNotice("预览草稿已添加。");
    };
    return (
        <div
            lang="zh-CN"
            className="mx-auto w-full max-w-7xl px-5 py-9 sm:px-8 lg:py-12"
        >
            <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
                <div className="flex items-center gap-3">
                    <BrandMark className="size-10 text-primary" />
                    <div>
                        <p className="text-base font-bold tracking-tight">
                            Morphix Workspace
                        </p>
                        <p className="text-xs text-muted-foreground">
                            品牌与组件预览 · 不操作业务数据
                        </p>
                    </div>
                </div>
                <Button
                    variant="outline"
                    onClick={() =>
                        setTheme(resolvedTheme === "dark" ? "light" : "dark")
                    }
                    aria-label="切换主题"
                >
                    {resolvedTheme === "dark" ? (
                        <Sun aria-hidden />
                    ) : (
                        <Moon aria-hidden />
                    )}
                    切换主题
                </Button>
            </div>
            <div className="grid min-w-0 gap-8 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-10">
                <aside
                    aria-label="预览工作区"
                    className="flex gap-2 overflow-x-auto lg:block lg:space-y-2"
                >
                    <a
                        href="#content-preview"
                        className="flex shrink-0 items-center gap-3 rounded-md bg-secondary px-4 py-3 text-sm font-semibold text-secondary-foreground"
                    >
                        <FileText className="size-4" aria-hidden />
                        内容
                    </a>
                    <a
                        href="#login-preview"
                        className="flex shrink-0 items-center gap-3 rounded-md px-4 py-3 text-sm text-muted-foreground hover:bg-accent"
                    >
                        <Settings2 className="size-4" aria-hidden />
                        登录展示
                    </a>
                    <p className="mt-12 hidden border-t border-border pt-5 text-xs leading-6 text-muted-foreground lg:block">
                        编辑、发布与管理。
                        <br />
                        让每一步都清楚可见。
                    </p>
                </aside>
                <div className="min-w-0 space-y-8">
                    <section id="content-preview">
                        <div className="mb-7 flex flex-wrap items-end justify-between gap-5">
                            <div>
                                <p className="mb-2 text-xs font-semibold tracking-widest text-primary">
                                    CONTENT LIBRARY
                                </p>
                                <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
                                    让内容开始生长。
                                </h1>
                                <p className="mt-3 max-w-lg text-sm leading-7 text-muted-foreground">
                                    一个安静、清晰的工作空间，管理值得被看见的内容。
                                </p>
                            </div>
                            <Dialog open={open} onOpenChange={setOpen}>
                                <DialogTrigger asChild>
                                    <Button>
                                        <Plus aria-hidden />
                                        新建草稿
                                    </Button>
                                </DialogTrigger>
                                <DialogContent>
                                    <DialogTitle className="text-xl font-bold">
                                        新建草稿
                                    </DialogTitle>
                                    <DialogDescription className="mt-2 text-sm text-muted-foreground">
                                        为内容起一个清晰的标题，之后再完善正文。
                                    </DialogDescription>
                                    <form
                                        onSubmit={save}
                                        className="mt-6 space-y-5"
                                    >
                                        <div className="space-y-2">
                                            <Label htmlFor="preview-title">
                                                文章标题
                                            </Label>
                                            <Input
                                                id="preview-title"
                                                value={title}
                                                onChange={(event) =>
                                                    setTitle(event.target.value)
                                                }
                                                required
                                                maxLength={200}
                                                placeholder="例如：我们的第一篇产品更新"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label htmlFor="preview-summary">
                                                摘要
                                            </Label>
                                            <Textarea
                                                id="preview-summary"
                                                placeholder="用几句话介绍这篇内容。"
                                            />
                                        </div>
                                        <div className="flex justify-end gap-2 pt-2">
                                            <DialogClose asChild>
                                                <Button variant="ghost">
                                                    取消
                                                </Button>
                                            </DialogClose>
                                            <Button
                                                type="submit"
                                                disabled={!title.trim()}
                                            >
                                                保存草稿
                                            </Button>
                                        </div>
                                    </form>
                                </DialogContent>
                            </Dialog>
                        </div>
                        {notice && (
                            <Notice className="mb-5 flex items-center gap-2">
                                <Check
                                    className="size-4 text-success"
                                    aria-hidden
                                />
                                {notice}
                            </Notice>
                        )}
                        <Card className="overflow-hidden">
                            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border px-5 py-5">
                                <div>
                                    <h2 className="text-base font-bold">
                                        全部内容
                                    </h2>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        {articles.length} 篇预览文章
                                    </p>
                                </div>
                                <div className="relative w-full sm:w-64">
                                    <Search
                                        className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground"
                                        aria-hidden
                                    />
                                    <Input
                                        className="pl-9"
                                        aria-label="搜索内容"
                                        placeholder="搜索标题…"
                                        value={query}
                                        onChange={(event) =>
                                            setQuery(event.target.value)
                                        }
                                    />
                                </div>
                            </div>
                            {shown.length ? (
                                <Table>
                                    <thead>
                                        <tr>
                                            <th scope="col">标题</th>
                                            <th scope="col">状态</th>
                                            <th scope="col">更新</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {shown.map((article) => (
                                            <tr key={article.id}>
                                                <td>
                      <p title={article.title} className="line-clamp-2 min-w-44 max-w-xl break-words font-semibold">
                                                        {article.title}
                                                    </p>
                                                    <p className="mt-1 text-xs text-muted-foreground">
                                                        {article.category}
                                                    </p>
                                                </td>
                                                <td>
                                                    <Badge
                                                        tone={
                                                            article.status ===
                                                            "published"
                                                                ? "positive"
                                                                : "neutral"
                                                        }
                                                    >
                                                        {article.status ===
                                                        "published" ? (
                                                            <>
                                                                <Check
                                                                    className="size-3"
                                                                    aria-hidden
                                                                />
                                                                已发布
                                                            </>
                                                        ) : (
                                                            "草稿"
                                                        )}
                                                    </Badge>
                                                </td>
                                                <td className="whitespace-nowrap text-muted-foreground">
                                                    {article.date}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </Table>
                            ) : (
                                <div className="px-5 py-14 text-center">
                                    <h3 className="font-semibold">
                                        没有找到相关内容
                                    </h3>
                                    <p className="mt-2 text-sm text-muted-foreground">
                                        换一个关键词，或清除搜索查看全部内容。
                                    </p>
                                    <Button
                                        variant="ghost"
                                        className="mt-4"
                                        onClick={() => setQuery("")}
                                    >
                                        清除搜索
                                    </Button>
                                </div>
                            )}
                            <div className="flex items-center justify-between gap-4 px-5 py-4 text-xs text-muted-foreground">
                                <span>草稿只在预览中保存</span>
                                <span>共 {shown.length} 条结果</span>
                            </div>
                        </Card>
                    </section>
                    <section
                        id="login-preview"
                        className="grid gap-6 xl:grid-cols-[1fr_340px]"
                    >
                        <div className="py-4">
                            <p className="text-xs font-semibold tracking-widest text-primary">
                                CONSISTENT BY DESIGN
                            </p>
                            <h2 className="mt-3 font-display text-3xl">
                                从内容，到每一次连接。
                            </h2>
                            <p className="mt-3 max-w-lg text-sm leading-7 text-muted-foreground">
                                同一套字体、颜色与交互，让管理界面和登录入口保持一致。
                            </p>
                            <div className="mt-6 flex flex-wrap gap-2">
                                <Badge tone="positive">可读状态</Badge>
                                <Badge>键盘操作</Badge>
                                <Badge>浅色 / 深色</Badge>
                            </div>
                        </div>
                        <Card className="p-6">
                            <h3 className="text-lg font-bold">登录展示</h3>
                            <p className="mt-1 text-xs text-muted-foreground">
                                组件排列预览，不发起认证
                            </p>
                            <div className="mt-5 flex border-b border-border">
                                <span className="border-b-2 border-primary px-3 py-2 text-sm font-semibold text-primary">
                                    邮箱
                                </span>
                            </div>
                            <div className="mt-5 space-y-2">
                                <Label htmlFor="preview-email">邮箱地址</Label>
                                <Input
                                    id="preview-email"
                                    type="email"
                                    placeholder="you@example.com"
                                />
                            </div>
                            <Button
                                className="mt-4 w-full"
                                onClick={() =>
                                    setNotice(
                                        "此处为展示预览，实际登录使用已发布的认证方式。",
                                    )
                                }
                            >
                                继续
                            </Button>
                            <p className="my-5 text-center text-xs text-muted-foreground">
                                或使用第三方账号
                            </p>
                            <div className="flex justify-center gap-3">
                                {methods.map((method) => (
                                    <Button
                                        key={method.slug}
                                        variant="outline"
                                        size="icon"
                                        aria-label={"预览 " + method.name}
                                        onClick={() =>
                                            setNotice(
                                                method.name +
                                                    " 图标预览；未发起认证。",
                                            )
                                        }
                                    >
                                        <AuthMethodIcon method={method} />
                                    </Button>
                                ))}
                            </div>
                        </Card>
                    </section>
                </div>
            </div>
        </div>
    );
}
