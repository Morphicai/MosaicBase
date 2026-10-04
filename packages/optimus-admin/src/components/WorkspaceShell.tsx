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
const entries = [
    { href: "/", name: "工作台", icon: Home, public: true },
    {
        href: "/content",
        name: "内容",
        icon: FileText,
        requires: ["platform:content:read"],
    },
    {
        href: "/categories",
        name: "分类",
        icon: FolderOpen,
        requires: ["platform:content:read"],
    },
    {
        href: "/media",
        name: "媒体",
        icon: Images,
        requires: ["platform:file:read"],
    },
    { href: "/site", name: "站点设置", icon: Settings, requires: ["platform:document:read"] },
    { href: "/account", name: "我的账号", icon: UserRound, public: true },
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
            setError("退出未完成，请重试");
        }
    };
    const navigation = (
        <nav aria-label="后台导航" className="space-y-1">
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
                    {entry.name}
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
                        管理后台
                    </span>
                </Link>
                <div className="flex items-center gap-2">
                    <span className="hidden max-w-40 truncate text-sm sm:block">
                        {user.fullName || user.account}
                    </span>
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label="切换主题"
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
                        aria-label="退出登录"
                        onClick={() => void logout()}
                    >
                        <LogOut aria-hidden />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="lg:hidden"
                        aria-label="切换导航"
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
                        内容与身份，归你掌控。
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
