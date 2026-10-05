"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { BrandMark, Button, useTheme } from "@optimus/design-system";
import { canAny } from "@optimus/permission";
import {
    FileText,
    FolderOpen,
    Images,
    Home,
    Languages,
    LogOut,
    Menu,
    Moon,
    Sun,
    Settings,
    UserRound,
    X,
} from "lucide-react";
import type { AdminUser } from "../lib/core";
import { api } from "../lib/browser";
import { useAdminLanguage } from "../lib/i18n/client";
/** 导航项的显示名走字典；键在 `src/lib/i18n/` 里维护。 */
const entries = [
    { href: "/", key: "shell.nav.workspace", icon: Home, public: true },
    {
        href: "/content",
        key: "shell.nav.content",
        icon: FileText,
        requires: ["platform:content:read"],
    },
    {
        href: "/categories",
        key: "shell.nav.categories",
        icon: FolderOpen,
        requires: ["platform:content:read"],
    },
    {
        href: "/media",
        key: "shell.nav.media",
        icon: Images,
        requires: ["platform:file:read"],
    },
    { href: "/site", key: "shell.nav.site", icon: Settings, requires: ["platform:document:read"] },
    { href: "/account", key: "shell.nav.account", icon: UserRound, public: true },
];
export default function WorkspaceShell({
    user,
    codes,
    children,
}: {
    user: AdminUser;
    codes: string[];
    children: React.ReactNode;
}) {
    const path = usePathname(),
        router = useRouter();
    const [expanded, setExpanded] = useState(false),
        [error, setError] = useState("");
    const { resolvedTheme, setTheme } = useTheme();
    const { language, setLanguage, t } = useAdminLanguage();
    const visible = entries.filter(
        (entry) =>
            entry.public ||
            canAny({ type: "admin", codes }, entry.requires || []),
    );
    const logout = async () => {
        try {
            await api("/session", { method: "DELETE" });
            router.replace("/login");
            router.refresh();
        } catch {
            setError(t("shell.logout.failed"));
        }
    };
    const navigation = (
        <nav aria-label={t("shell.nav.aria")} className="space-y-1">
            {visible.map((entry) => (
                <Link
                    key={entry.href}
                    href={entry.href}
                    onClick={() => setExpanded(false)}
                    aria-current={
                        path === entry.href ||
                        (entry.href !== "/" &&
                            path.startsWith(entry.href + "/"))
                            ? "page"
                            : undefined
                    }
                    className={
                        "flex items-center gap-3 rounded-md px-4 py-3 text-sm font-semibold " +
                        (path === entry.href ||
                        (entry.href !== "/" &&
                            path.startsWith(entry.href + "/"))
                            ? "bg-secondary text-secondary-foreground"
                            : "text-muted-foreground hover:bg-accent")
                    }
                >
                    <entry.icon className="size-4" aria-hidden />
                    {t(entry.key)}
                </Link>
            ))}
        </nav>
    );
    return (
        <div className="min-h-dvh">
            <header className="sticky top-0 z-40 flex h-18 items-center justify-between gap-4 border-b border-border bg-background px-5 lg:px-8">
                <Link
                    href="/"
                    className="flex items-center gap-2.5 text-xl font-bold"
                >
                    <BrandMark className="size-9 text-primary" aria-hidden />
                    Morphix
                    <span className="hidden text-xs font-medium text-muted-foreground sm:inline">
                        {t("shell.brand.subtitle")}
                    </span>
                </Link>
                <div className="flex items-center gap-2">
                    <span className="hidden max-w-40 truncate text-sm sm:block">
                        {user.fullName || user.account}
                    </span>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("shell.language.toggle")}
                        title={t("shell.language.toggle")}
                        onClick={() =>
                            setLanguage(language === "zh-CN" ? "en-US" : "zh-CN")
                        }
                    >
                        <Languages aria-hidden />
                        <span className="ml-1.5 text-xs font-semibold">
                            {language === "zh-CN" ? "EN" : "中"}
                        </span>
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("shell.theme.toggle")}
                        onClick={() =>
                            setTheme(
                                resolvedTheme === "dark" ? "light" : "dark",
                            )
                        }
                    >
                        {resolvedTheme === "dark" ? (
                            <Sun aria-hidden />
                        ) : (
                            <Moon aria-hidden />
                        )}
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("shell.logout.action")}
                        onClick={() => void logout()}
                    >
                        <LogOut aria-hidden />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="lg:hidden"
                        aria-label={t("shell.nav.toggle")}
                        aria-expanded={expanded}
                        onClick={() => setExpanded(!expanded)}
                    >
                        {expanded ? <X aria-hidden /> : <Menu aria-hidden />}
                    </Button>
                </div>
            </header>
            <div className="mx-auto grid max-w-[1600px] lg:grid-cols-[220px_minmax(0,1fr)]">
                <aside className="hidden border-r border-border px-5 py-8 lg:block">
                    {navigation}
                    <p className="mt-12 border-t border-border pt-5 text-xs leading-6 text-muted-foreground">
                        {t("shell.tagline.text")}
                    </p>
                </aside>
                <div className="min-w-0">
                    {expanded && (
                        <div className="border-b border-border px-5 py-4 lg:hidden">
                            {navigation}
                        </div>
                    )}
                    {error && (
                        <p role="alert" className="px-6 py-3 text-destructive">
                            {error}
                        </p>
                    )}
                    <main className="p-5 sm:p-8 lg:p-10">{children}</main>
                </div>
            </div>
        </div>
    );
}
