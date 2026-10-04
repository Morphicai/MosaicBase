"use client";
import { useState } from "react";
import {
    Button,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
    Input,
    Label,
    Notice,
    Textarea,
} from "@optimus/design-system";
import type { SiteConfig, SiteLink } from "@optimus/site-contract";
import { api } from "../lib/browser";
import { publicMediaUrl } from "../lib/content";
import MediaLibrary from "./MediaLibrary";

function LinkFields({
    title,
    value,
    onChange,
    disabled,
}: {
    title: string;
    value: SiteLink[];
    onChange: (items: SiteLink[]) => void;
    disabled: boolean;
}) {
    return (
        <section className="space-y-4">
            <h3 className="text-sm font-semibold">{title}</h3>
            {value.map((link, index) => (
                <div key={index} className="flex flex-wrap items-end gap-2">
                    <div className="w-36">
                        <Label htmlFor={`${title}-label-${index}`}>名称</Label>
                        <Input
                            id={`${title}-label-${index}`}
                            value={link.label}
                            maxLength={80}
                            onChange={(e) =>
                                onChange(
                                    value.map((item, i) =>
                                        i === index
                                            ? { ...item, label: e.target.value }
                                            : item,
                                    ),
                                )
                            }
                        />
                    </div>
                    <div className="min-w-0 flex-1">
                        <Label htmlFor={`${title}-url-${index}`}>地址</Label>
                        <Input
                            id={`${title}-url-${index}`}
                            value={link.href}
                            maxLength={500}
                            onChange={(e) =>
                                onChange(
                                    value.map((item, i) =>
                                        i === index
                                            ? { ...item, href: e.target.value }
                                            : item,
                                    ),
                                )
                            }
                            placeholder="/blog 或 https://example.com"
                        />
                    </div>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                            onChange(value.filter((_, i) => i !== index))
                        }
                        aria-label={`移除${title}第 ${index + 1} 项`}
                    >
                        移除
                    </Button>
                </div>
            ))}
            <Button
                variant="outline"
                size="sm"
                disabled={disabled || value.length >= 10}
                onClick={() => onChange([...value, { label: "", href: "/" }])}
            >
                添加{title}
            </Button>
        </section>
    );
}
export default function SiteSettings({
    initial,
    canWrite,
    canReadMedia,
    canWriteMedia,
}: {
    initial: SiteConfig;
    canWrite: boolean;
    canReadMedia: boolean;
    canWriteMedia: boolean;
}) {
    const [form, setForm] = useState(initial),
        [busy, setBusy] = useState(false),
        [dirty, setDirty] = useState(false),
        [error, setError] = useState(""),
        [message, setMessage] = useState("");
    const [picker, setPicker] = useState<"logo" | "hero" | "seo" | null>(null);
    function change(update: Partial<SiteConfig>) {
        setForm((value) => ({ ...value, ...update }));
        setDirty(true);
        setMessage("");
    }
    function imageChange(slot: "logo" | "hero" | "seo", url: string) {
        if (slot === "logo") change({ logoUrl: url });
        else if (slot === "hero")
            change({ home: { ...form.home, imageUrl: url } });
        else change({ seo: { ...form.seo, imageUrl: url } });
    }
    async function save(event: React.FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError("");
        setMessage("");
        try {
            setForm(
                await api<SiteConfig>("/core/site", {
                    method: "PUT",
                    body: JSON.stringify(form),
                    preservePage: true,
                }),
            );
            setDirty(false);
            setMessage("站点设置已保存，刷新前台即可查看。");
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    function previewUrl(url: string) {
        if (url.startsWith("/api/proxy/file/")) return url;
        try { return new URL(url, form.publicUrl).toString(); } catch { return ""; }
    }
    function imageField(
        slot: "logo" | "hero" | "seo",
        title: string,
        url: string,
    ) {
        return (
            <div>
                <Label htmlFor={`site-image-${slot}`}>{title}</Label>
                <Input
                    id={`site-image-${slot}`}
                    value={url}
                    onChange={(e) => imageChange(slot, e.target.value)}
                    maxLength={500}
                    placeholder="公开图片地址，或从媒体库选择"
                />
                {canReadMedia && (
                    <Button
                        className="mt-2"
                        variant="outline"
                        size="sm"
                        onClick={() => setPicker(slot)}
                    >
                        选择{title}
                    </Button>
                )}
                {url && (
                    <img
                        className="mt-3 max-h-36 max-w-full rounded-md object-contain"
                        src={previewUrl(url)}
                        alt={title + "预览"}
                    />
                )}
            </div>
        );
    }
    return (
        <div className="max-w-5xl">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold">站点设置</h1>
                    <p className="mt-2 text-muted-foreground">
                        维护官网展示，保存后在下一次请求生效。
                    </p>
                </div>
                <a
                    href={form.publicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-semibold text-primary"
                >
                    打开前台 ↗
                </a>
            </div>
            <Notice className="my-6">
                这里的设置会公开给访客，请勿填写密钥或私人信息。
            </Notice>
            {error && (
                <Notice role="alert" className="mb-6">
                    {error} 输入内容已保留。
                </Notice>
            )}
            {message && (
                <Notice role="status" className="mb-6">
                    {message}
                </Notice>
            )}
            <form onSubmit={save}>
                <fieldset
                    disabled={!canWrite || busy}
                    className="m-0 min-w-0 space-y-9 border-0 p-0"
                >
                    <section className="grid gap-x-8 gap-y-5 border-b border-border pb-9 md:grid-cols-[200px_minmax(0,1fr)]">
                        <div>
                            <h2 className="font-semibold">站点身份</h2>
                            <p className="mt-2 text-sm text-muted-foreground">
                                名称、域名与 Logo
                            </p>
                        </div>
                        <div className="min-w-0 space-y-5">
                            <div>
                                <Label htmlFor="site-name">站点名称</Label>
                                <Input
                                    id="site-name"
                                    required
                                    maxLength={120}
                                    value={form.name}
                                    onChange={(e) =>
                                        change({ name: e.target.value })
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="site-description">
                                    站点描述
                                </Label>
                                <Textarea
                                    id="site-description"
                                    rows={3}
                                    maxLength={500}
                                    value={form.description}
                                    onChange={(e) =>
                                        change({ description: e.target.value })
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="site-url">公开站点 URL</Label>
                                <Input
                                    id="site-url"
                                    type="url"
                                    required
                                    value={form.publicUrl}
                                    onChange={(e) =>
                                        change({ publicUrl: e.target.value })
                                    }
                                />
                                <p className="mt-2 text-xs text-muted-foreground">
                                    填写完整域名和协议，不含路径；用于
                                    canonical、分享和 sitemap。
                                </p>
                            </div>
                            {imageField("logo", "Logo", form.logoUrl)}
                        </div>
                    </section>
                    <section className="grid gap-x-8 gap-y-5 border-b border-border pb-9 md:grid-cols-[200px_minmax(0,1fr)]">
                        <div>
                            <h2 className="font-semibold">首页</h2>
                            <p className="mt-2 text-sm text-muted-foreground">
                                介绍和主要入口
                            </p>
                        </div>
                        <div className="min-w-0 space-y-5">
                            <div>
                                <Label htmlFor="home-eyebrow">引导文字</Label>
                                <Input
                                    id="home-eyebrow"
                                    value={form.home.eyebrow}
                                    maxLength={80}
                                    onChange={(e) =>
                                        change({
                                            home: {
                                                ...form.home,
                                                eyebrow: e.target.value,
                                            },
                                        })
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="home-title">首页标题</Label>
                                <Input
                                    id="home-title"
                                    required
                                    maxLength={200}
                                    value={form.home.title}
                                    onChange={(e) =>
                                        change({
                                            home: {
                                                ...form.home,
                                                title: e.target.value,
                                            },
                                        })
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="home-description">
                                    首页说明
                                </Label>
                                <Textarea
                                    id="home-description"
                                    value={form.home.description}
                                    rows={3}
                                    maxLength={1000}
                                    onChange={(e) =>
                                        change({
                                            home: {
                                                ...form.home,
                                                description: e.target.value,
                                            },
                                        })
                                    }
                                />
                            </div>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <div>
                                    <Label htmlFor="home-action-label">
                                        按钮文字
                                    </Label>
                                    <Input
                                        id="home-action-label"
                                        required
                                        value={form.home.action.label}
                                        onChange={(e) =>
                                            change({
                                                home: {
                                                    ...form.home,
                                                    action: {
                                                        ...form.home.action,
                                                        label: e.target.value,
                                                    },
                                                },
                                            })
                                        }
                                    />
                                </div>
                                <div>
                                    <Label htmlFor="home-action-url">
                                        按钮地址
                                    </Label>
                                    <Input
                                        id="home-action-url"
                                        required
                                        value={form.home.action.href}
                                        onChange={(e) =>
                                            change({
                                                home: {
                                                    ...form.home,
                                                    action: {
                                                        ...form.home.action,
                                                        href: e.target.value,
                                                    },
                                                },
                                            })
                                        }
                                    />
                                </div>
                            </div>
                            {imageField("hero", "首页图片", form.home.imageUrl)}
                            <details>
                                <summary className="cursor-pointer text-sm font-semibold">
                                    首页展示条目（可选）
                                </summary>
                                <div className="mt-5 space-y-4">
                                    {form.home.highlights.map((item, index) => (
                                        <div
                                            key={index}
                                            className="space-y-2 border-b border-border pb-4"
                                        >
                                            <Input
                                                aria-label={`展示条目 ${
                                                    index + 1
                                                } 标题`}
                                                value={item.title}
                                                onChange={(e) =>
                                                    change({
                                                        home: {
                                                            ...form.home,
                                                            highlights:
                                                                form.home.highlights.map(
                                                                    (row, i) =>
                                                                        i ===
                                                                        index
                                                                            ? {
                                                                                  ...row,
                                                                                  title: e
                                                                                      .target
                                                                                      .value,
                                                                              }
                                                                            : row,
                                                                ),
                                                        },
                                                    })
                                                }
                                            />
                                            <Textarea
                                                aria-label={`展示条目 ${
                                                    index + 1
                                                } 说明`}
                                                value={item.description}
                                                onChange={(e) =>
                                                    change({
                                                        home: {
                                                            ...form.home,
                                                            highlights:
                                                                form.home.highlights.map(
                                                                    (row, i) =>
                                                                        i ===
                                                                        index
                                                                            ? {
                                                                                  ...row,
                                                                                  description:
                                                                                      e
                                                                                          .target
                                                                                          .value,
                                                                              }
                                                                            : row,
                                                                ),
                                                        },
                                                    })
                                                }
                                            />
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                onClick={() =>
                                                    change({
                                                        home: {
                                                            ...form.home,
                                                            highlights:
                                                                form.home.highlights.filter(
                                                                    (_, i) =>
                                                                        i !==
                                                                        index,
                                                                ),
                                                        },
                                                    })
                                                }
                                            >
                                                移除条目
                                            </Button>
                                        </div>
                                    ))}
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={
                                            form.home.highlights.length >= 6
                                        }
                                        onClick={() =>
                                            change({
                                                home: {
                                                    ...form.home,
                                                    highlights: [
                                                        ...form.home.highlights,
                                                        {
                                                            title: "",
                                                            description: "",
                                                        },
                                                    ],
                                                },
                                            })
                                        }
                                    >
                                        添加展示条目
                                    </Button>
                                </div>
                            </details>
                        </div>
                    </section>
                    <section className="grid gap-x-8 gap-y-5 border-b border-border pb-9 md:grid-cols-[200px_minmax(0,1fr)]">
                        <div>
                            <h2 className="font-semibold">导航与页脚</h2>
                        </div>
                        <div className="min-w-0 space-y-7">
                            <LinkFields
                                title="导航链接"
                                value={form.navigation}
                                onChange={(navigation) =>
                                    change({ navigation })
                                }
                                disabled={busy}
                            />
                            <div>
                                <Label htmlFor="footer-text">页脚文字</Label>
                                <Textarea
                                    id="footer-text"
                                    value={form.footer.text}
                                    rows={3}
                                    onChange={(e) =>
                                        change({
                                            footer: {
                                                ...form.footer,
                                                text: e.target.value,
                                            },
                                        })
                                    }
                                />
                            </div>
                            <LinkFields
                                title="页脚链接"
                                value={form.footer.links}
                                onChange={(links) =>
                                    change({
                                        footer: { ...form.footer, links },
                                    })
                                }
                                disabled={busy}
                            />
                        </div>
                    </section>
                    <section className="grid gap-x-8 gap-y-5 md:grid-cols-[200px_minmax(0,1fr)]">
                        <div>
                            <h2 className="font-semibold">搜索与分享</h2>
                            <p className="mt-2 text-sm text-muted-foreground">
                                留空标题和描述时使用站点名称与描述。
                            </p>
                        </div>
                        <div className="min-w-0 space-y-5">
                            <div>
                                <Label htmlFor="site-seo-title">
                                    首页 SEO 标题
                                </Label>
                                <Input
                                    id="site-seo-title"
                                    maxLength={200}
                                    value={form.seo.title}
                                    onChange={(e) =>
                                        change({
                                            seo: {
                                                ...form.seo,
                                                title: e.target.value,
                                            },
                                        })
                                    }
                                />
                            </div>
                            <div>
                                <Label htmlFor="site-seo-description">
                                    首页 SEO 描述
                                </Label>
                                <Textarea
                                    id="site-seo-description"
                                    maxLength={500}
                                    value={form.seo.description}
                                    onChange={(e) =>
                                        change({
                                            seo: {
                                                ...form.seo,
                                                description: e.target.value,
                                            },
                                        })
                                    }
                                />
                            </div>
                            {imageField("seo", "分享图片", form.seo.imageUrl)}
                        </div>
                    </section>
                </fieldset>
                {canWrite && (
                    <div className="mt-9 flex items-center gap-4 border-t border-border pt-6">
                        <Button type="submit" disabled={busy || !dirty}>
                            {busy ? "保存中…" : "保存站点设置"}
                        </Button>
                        <span className="text-xs text-muted-foreground">
                            {dirty ? "有未保存修改" : "已保存"}
                        </span>
                    </div>
                )}
            </form>
            <Dialog
                open={picker !== null}
                onOpenChange={(open) => {
                    if (!open) setPicker(null);
                }}
            >
                <DialogContent className="max-h-[85dvh] max-w-4xl overflow-y-auto">
                    <DialogTitle>选择站点图片</DialogTitle>
                    <DialogDescription>只使用已公开的媒体。</DialogDescription>
                    <MediaLibrary
                        canWrite={canWriteMedia}
                        onSelect={(file) => {
                            if (picker)
                                imageChange(picker, publicMediaUrl(file));
                            setPicker(null);
                        }}
                    />
                </DialogContent>
            </Dialog>
        </div>
    );
}
