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
import type { SiteConfig, SiteLink, LocalizedCopy } from "@optimus/site-contract";
import { api } from "../lib/browser";
import { publicMediaUrl } from "../lib/content";
import MediaLibrary from "./MediaLibrary";
import { useAdminLanguage } from "../lib/i18n/client";

/**
 * 编辑视图：默认语言那一份文案摊平，加上语言中立字段。
 *
 * 存储形状是按语言分组的（`copy`），但本页一次只编辑一种语言——把嵌套结构
 * 收在这一层适配里，下面的表单代码与语言化之前完全一致。逐语言切换的入口
 * 由后续任务补上；这里先保证既有字段仍可读写，且保存时不会丢掉其他语言。
 */
type SiteDraft = {
    publicUrl: string;
    logoUrl: string;
    defaultLanguage: string;
    enabledLanguages: string[];
    name: string;
    description: string;
    home: LocalizedCopy["home"];
    navigation: SiteLink[];
    footer: LocalizedCopy["footer"];
    seo: { title: string; description: string; imageUrl: string };
};

/** 编辑某种语言时，语言中立字段不随语言变化，所以每次都要从配置里重新取。 */
function neutralize(config: SiteConfig) {
    return {
        publicUrl: config.publicUrl,
        logoUrl: config.logoUrl,
        defaultLanguage: config.defaultLanguage,
        enabledLanguages: config.enabledLanguages,
    };
}

/** 该语言还没有文案时，用默认语言那一份作为初始值，并把 `missing` 标出来。 */
function toDraft(config: SiteConfig, language: string): SiteDraft & { missing: boolean } {
    const copy = config.copy[language];
    if (!copy) {
        const fallback = config.copy[config.defaultLanguage];
        return {
            ...neutralize(config),
            name: fallback?.name ?? "",
            description: fallback?.description ?? "",
            home: fallback?.home ?? { eyebrow: "", title: "", description: "", imageUrl: "", action: { label: "", href: "/" }, highlights: [] },
            navigation: fallback?.navigation ?? [],
            footer: fallback?.footer ?? { text: "", links: [] },
            seo: { title: "", description: "", imageUrl: config.seo.imageUrl },
            missing: true,
        };
    }
    return {
        ...neutralize(config),
        name: copy.name,
        description: copy.description,
        home: copy.home,
        navigation: copy.navigation,
        footer: copy.footer,
        seo: { ...copy.seo, imageUrl: config.seo.imageUrl },
        missing: false,
    };
}

/** 把编辑结果写回**该语言**那一份；其他语言的文案原样保留。 */
function toConfig(draft: SiteDraft, previous: SiteConfig, language: string): SiteConfig {
    return {
        publicUrl: draft.publicUrl,
        logoUrl: draft.logoUrl,
        defaultLanguage: draft.defaultLanguage,
        enabledLanguages: draft.enabledLanguages,
        copy: {
            ...previous.copy,
            [language]: {
                name: draft.name,
                description: draft.description,
                home: draft.home,
                navigation: draft.navigation,
                footer: draft.footer,
                seo: { title: draft.seo.title, description: draft.seo.description },
            },
        },
        seo: { imageUrl: draft.seo.imageUrl },
    };
}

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
    // 取词函数由组件自己订阅，避免把 t 当成 prop 层层传参。
    const { t } = useAdminLanguage();
    return (
        <section className="space-y-4">
            <h3 className="text-sm font-semibold">{title}</h3>
            {value.map((link, index) => (
                <div key={index} className="flex flex-wrap items-end gap-2">
                    <div className="w-36">
                        <Label htmlFor={`${title}-label-${index}`}>{t("site.link.label.name")}</Label>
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
                        <Label htmlFor={`${title}-url-${index}`}>{t("site.link.label.url")}</Label>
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
                            placeholder={t("site.link.placeholder.url")}
                        />
                    </div>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                            onChange(value.filter((_, i) => i !== index))
                        }
                        aria-label={`${t("site.link.label.remove")} ${title} ${index + 1}`}
                    >
                        {t("site.link.label.remove")}
                    </Button>
                </div>
            ))}
            <Button
                variant="outline"
                size="sm"
                disabled={disabled || value.length >= 10}
                onClick={() => onChange([...value, { label: "", href: "/" }])}
            >
                {t("site.link.label.add", { title })}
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
    const { t } = useAdminLanguage();
    // 编辑中的内容语言与界面语言是两件事：界面语言决定按钮和标签用什么话，
    // 内容语言决定正在编辑哪一份文案。切换界面语言不应改变编辑对象。
    const [editing, setEditing] = useState(initial.defaultLanguage);
    const [stored, setStored] = useState(initial),
        [form, setForm] = useState(() => toDraft(initial, initial.defaultLanguage)),
        [busy, setBusy] = useState(false),
        [dirty, setDirty] = useState(false),
        [error, setError] = useState(""),
        [message, setMessage] = useState("");
    const [picker, setPicker] = useState<"logo" | "hero" | "seo" | null>(null);
    function change(update: Partial<SiteDraft>) {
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
            const saved = await api<SiteConfig>("/core/site", {
                method: "PUT",
                body: JSON.stringify(toConfig(form, stored, editing)),
                preservePage: true,
            });
            setStored(saved);
            setForm(toDraft(saved, editing));
            setDirty(false);
            setMessage(t("site.saved.notice"));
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
                    placeholder={t("site.media.placeholder")}
                />
                {canReadMedia && (
                    <Button
                        className="mt-2"
                        variant="outline"
                        size="sm"
                        onClick={() => setPicker(slot)}
                    >
                        {t("site.media.choose", { title })}
                    </Button>
                )}
                {url && (
                    <img
                        className="mt-3 max-h-36 max-w-full rounded-md object-contain"
                        src={previewUrl(url)}
                        alt={t("site.media.preview", { title })}
                    />
                )}
            </div>
        );
    }
    return (
        <div className="max-w-5xl">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold">{t("site.title.text")}</h1>
                    <p className="mt-2 text-muted-foreground">
                        {t("site.subtitle.text")}
                    </p>
                </div>
                <a
                    href={form.publicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-semibold text-primary"
                >
                    {t("site.open.action")}
                </a>
            </div>
            <Notice className="my-6">
                {t("site.unsaved.warning")}
            </Notice>
            <section className="my-6 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">
                        {t("site.language.editing")}
                    </span>
                    {stored.enabledLanguages.map((code) => {
                        const missing = !stored.copy[code];
                        return (
                            <Button
                                key={code}
                                type="button"
                                size="sm"
                                variant={editing === code ? "default" : "outline"}
                                onClick={() => {
                                    setEditing(code);
                                    setForm(toDraft(stored, code));
                                    setDirty(false);
                                    setMessage("");
                                }}
                            >
                                {code}
                                {code === stored.defaultLanguage &&
                                    ` · ${t("site.language.default")}`}
                                {missing && ` · ${t("site.language.missing")}`}
                            </Button>
                        );
                    })}
                </div>
                <p className="text-xs text-muted-foreground">
                    {t("site.language.hint")}
                </p>
            </section>
            {form.missing && (
                <Notice role="status" className="mb-6">
                    {t("site.language.missingnote", { language: editing })}
                </Notice>
            )}
            {error && (
                <Notice role="alert" className="mb-6">
                    {t("site.error.kept", { message: error })}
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
                            <h2 className="font-semibold">{t("site.identity.title")}</h2>
                            <p className="mt-2 text-sm text-muted-foreground">
                                {t("site.identity.hint")}
                            </p>
                        </div>
                        <div className="min-w-0 space-y-5">
                            <div>
                                <Label htmlFor="site-name">{t("site.label.name")}</Label>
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
                                    {t("site.label.description")}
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
                                <Label htmlFor="site-url">{t("site.label.domain")}</Label>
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
                                    {t("site.label.domainhint")}
                                </p>
                            </div>
                            {imageField("logo", t("site.label.logo"), form.logoUrl)}
                        </div>
                    </section>
                    <section className="grid gap-x-8 gap-y-5 border-b border-border pb-9 md:grid-cols-[200px_minmax(0,1fr)]">
                        <div>
                            <h2 className="font-semibold">{t("site.title.home")}</h2>
                            <p className="mt-2 text-sm text-muted-foreground">
                                {t("site.home.hint")}
                            </p>
                        </div>
                        <div className="min-w-0 space-y-5">
                            <div>
                                <Label htmlFor="home-eyebrow">{t("site.home.label.eyebrow")}</Label>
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
                                <Label htmlFor="home-title">{t("site.home.label.title")}</Label>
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
                                    {t("site.home.label.description")}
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
                                        {t("site.home.label.button")}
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
                                        {t("site.home.label.buttonurl")}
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
                            {imageField("hero", t("site.home.label.image"), form.home.imageUrl)}
                            <details>
                                <summary className="cursor-pointer text-sm font-semibold">
                                    {t("site.home.label.entries")}
                                </summary>
                                <div className="mt-5 space-y-4">
                                    {form.home.highlights.map((item, index) => (
                                        <div
                                            key={index}
                                            className="space-y-2 border-b border-border pb-4"
                                        >
                                            <Input
                                                aria-label={t("site.home.entry.title", { index: index + 1 })}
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
                                                aria-label={t("site.home.entry.description", { index: index + 1 })}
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
                                                {t("site.home.remove.entry")}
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
                                        {t("site.home.add.entry")}
                                    </Button>
                                </div>
                            </details>
                        </div>
                    </section>
                    <section className="grid gap-x-8 gap-y-5 border-b border-border pb-9 md:grid-cols-[200px_minmax(0,1fr)]">
                        <div>
                            <h2 className="font-semibold">{t("site.nav.title")}</h2>
                        </div>
                        <div className="min-w-0 space-y-7">
                            <LinkFields
                                title={t("site.nav.label.links")}
                                value={form.navigation}
                                onChange={(navigation) =>
                                    change({ navigation })
                                }
                                disabled={busy}
                            />
                            <div>
                                <Label htmlFor="footer-text">{t("site.nav.label.footer")}</Label>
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
                                title={t("site.nav.label.footerlinks")}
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
                            <h2 className="font-semibold">{t("site.meta.title")}</h2>
                            <p className="mt-2 text-sm text-muted-foreground">
                                {t("site.meta.hint")}
                            </p>
                        </div>
                        <div className="min-w-0 space-y-5">
                            <div>
                                <Label htmlFor="site-seo-title">
                                    {t("site.meta.label.title")}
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
                                    {t("site.meta.label.description")}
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
                            {imageField("seo", t("site.meta.image"), form.seo.imageUrl)}
                        </div>
                    </section>
                </fieldset>
                {canWrite && (
                    <div className="mt-9 flex items-center gap-4 border-t border-border pt-6">
                        <Button type="submit" disabled={busy || !dirty}>
                            {busy ? t("site.action.save.busy") : t("site.action.save.idle")}
                        </Button>
                        <span className="text-xs text-muted-foreground">
                            {dirty ? t("site.status.dirty") : t("site.status.saved")}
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
                    <DialogTitle>{t("site.media.dialog.title")}</DialogTitle>
                    <DialogDescription>{t("site.media.dialog.note")}</DialogDescription>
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
