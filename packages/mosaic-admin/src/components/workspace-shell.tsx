"use client";
import { useInterfaceText } from "@/components/providers";
import type { EmbedEntry } from "@/lib/embed";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, FileText, HardDrive, HelpCircle, House, KeyRound, KeySquare, Languages, LogOut, Menu, Plus, Rocket, Server, ShieldCheck, UserCog, UserRound, UsersRound, X } from "lucide-react";
import { matches } from "@mosaic-base/permission";
import { Brand } from "./brand";
import { Controls } from "./controls";



import { DEMO_GROUPS, demoEntry } from "@/lib/demo-catalog";
import type { AdminSelf } from "@/lib/contracts";
import type { Dictionary } from "@/lib/dictionary";

type Props = { user: AdminSelf; t: Dictionary; applications?: EmbedEntry[]; locale: string; children: React.ReactNode };

/** 工作区外壳：体验态按 内容/站点/用户与访问/收集/系统 五组导航；工作台、头像菜单（个人·帮助·退出）。 */
export function WorkspaceShell({ applications = [],  user, t, locale, children }: Props) {
  const text = useInterfaceText();
  const pathname = usePathname(), router = useRouter();
  const isDemo = pathname.startsWith("/demo");
  const prefix = isDemo ? "/demo" : "";
  const [open, setOpen] = useState(false), [error, setError] = useState(""), [pending, setPending] = useState(false);

  const canContent = user.perms.some(p => matches(p, "platform:content:read")) || user.perms.includes("*");
  const canFileRead = user.perms.some(p => matches(p, "platform:file:read")) || user.perms.includes("*");
  const canDocRead = user.perms.some(p => matches(p, "platform:document:read")) || user.perms.includes("*");
  const canUserRead = user.perms.some(p => matches(p, "platform:user:read")) || user.perms.includes("*");
  const canRoleRead = user.perms.some(p => matches(p, "platform:role:read")) || user.perms.includes("*");
  const canClientUserRead = user.perms.some(p => matches(p, "platform:client-user:read")) || user.perms.includes("*");
  const canServiceRead = user.perms.some(p=>matches(p,"platform:service:read"));
  const canStorageRead = user.perms.some(p => matches(p, "platform:storage:read"));
  const canSecretsRead = user.perms.some(p => matches(p, "platform:secrets:read"));
  const canDeployRead = user.perms.some(p => matches(p, "platform:deploy:read"));
  const canAuthRead = user.type === 0;
  const canI18nRead = user.perms.some(p => matches(p, "platform:i18n:read")) || user.perms.includes("*");
  const canAccessGroup = canUserRead || canRoleRead || canClientUserRead || canAuthRead || canI18nRead;

  async function logout() {
    setPending(true); setError("");
    try {
      if (isDemo) {
        await fetch("/api/demo", { method: "POST" });
        router.replace("/login"); router.refresh(); return;
      }
      const response = await fetch("/api/session", { method: "DELETE" });
      const result = await response.json();
      if (result.localSignedOut) { window.location.replace("/login?logout=unconfirmed"); return; }
      if (!response.ok) throw Error();
      router.replace("/login"); router.refresh();
    } catch { setError(t.unavailable); setPending(false); }
  }

  function renderHome() {
    const active = pathname === prefix + "/";
    return <Link key="home" href={prefix + "/"} onClick={() => setOpen(false)} aria-current={active ? "page" : undefined}
      className={"flex items-center gap-2.5 rounded-md py-2 pl-3 pr-2.5 text-sm font-medium transition-colors " + (active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}>
      <House className="size-4 shrink-0" /><span className="flex-1">{t.home}</span>
    </Link>;
  }

  function renderItem(href: string, label: string, Icon: typeof FileText, active: boolean) {
    return <Link key={href} href={prefix + href.split("#")[0]} onClick={() => setOpen(false)} aria-current={active ? "page" : undefined}
      className={"relative flex items-center gap-2.5 rounded-md py-2 pl-3 pr-2.5 text-sm font-medium transition-colors " + (active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}>
      {active && <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-primary" aria-hidden />}
      <Icon className="size-4 shrink-0" /><span className="flex-1">{label}</span>
    </Link>;
  }

  function renderApplications(entries: EmbedEntry[], depth = 0): React.ReactNode {
    return entries.map(entry => <div key={entry.key} className="space-y-1">
      <div style={{ paddingLeft: depth * 12 }}>
        {entry.embedUrl
          ? renderItem(`/embed/${entry.key}`, entry.menuTitle, KeySquare, pathname === `/embed/${entry.key}`)
          : <p className="px-3 text-xs text-muted-foreground">{entry.menuTitle}</p>}
      </div>
      {renderApplications(entry.children || [], depth + 1)}
    </div>);
  }

  function applicationTitle(entries: EmbedEntry[]): string | undefined {
    for (const entry of entries) {
      if (pathname === `/embed/${entry.key}`) return entry.menuTitle;
      const title = applicationTitle(entry.children || []);
      if (title) return title;
    }
  }

  const nav = (
    <nav aria-label={t.navigation} className="space-y-5">
      {renderHome()}
      {!isDemo && renderApplications(applications)}
      {isDemo
        ? DEMO_GROUPS.map(group => (
          <div key={group.key} className="space-y-1">
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">{group.label}</p>
            {group.entries.map(item => renderItem(item.href, item.label, item.icon, pathname === prefix + item.href.split("#")[0]))}
          </div>
        ))
        : (
          <>
            {(canContent || canFileRead || canDocRead) && (
              <div className="space-y-1">
                {canContent && renderItem("/articles", t.articles, FileText, pathname === "/articles")}
                {canContent && renderItem("/categories", text("admin.ui.categories"), FileText, pathname === "/categories")}
                {canFileRead && renderItem("/media", text("admin.ui.medialibrary"), FileText, pathname === "/media")}
                {canDocRead && renderItem("/site", text("admin.ui.site"), FileText, pathname === "/site")}
              </div>
            )}
            {canStorageRead && renderItem("/storage", t.storageUi.title, HardDrive, pathname === "/storage")}
            {canSecretsRead && renderItem("/secrets", t.secretsUi.title, KeyRound, pathname === "/secrets")}
            {canDeployRead && renderItem("/deploy-targets", t.deployUi.navTargets, Server, pathname === "/deploy-targets")}
            {canDeployRead && renderItem("/deployments", t.deployUi.navDeployments, Rocket, pathname === "/deployments")}
            {canDeployRead && renderItem("/deploy-health", t.deployUi.navHealth, Activity, pathname === "/deploy-health")}
            {canServiceRead && renderItem("/services", t.serviceUi.services, KeySquare, pathname === "/services")}
            {canAccessGroup && (
              <div className="space-y-1">
                <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">{text("admin.ui.usersandaccess")}</p>
                {canUserRead && renderItem("/users", text("admin.ui.operatoraccounts"), UserCog, pathname === "/users")}
                {canRoleRead && renderItem("/roles", text("admin.ui.roles"), ShieldCheck, pathname === "/roles")}
                {canClientUserRead && renderItem("/client-users", text("admin.ui.clientusers"), UsersRound, pathname === "/client-users")}
                {canAuthRead && renderItem("/auth-providers", t.authUi.authentication, KeySquare, pathname === "/auth-providers")}
                {canI18nRead && renderItem("/i18n", t.i18nNav, Languages, pathname === "/i18n")}
              </div>
            )}
          </>
        )}
    </nav>
  );

  const pathKey = pathname.replace(/^\/demo/, "") || "/";
  const titleSource = demoEntry(pathKey);
  const pageTitles: Record<string, string> = { "/personal": text("admin.account.title"), "/": t.home, "/users": text("admin.ui.operatoraccounts"), "/roles": text("admin.ui.roles"), "/client-users": text("admin.ui.clientusers"), "/categories": text("admin.ui.categories"), "/media": text("admin.ui.medialibrary"), "/site": text("admin.ui.sitesettings"), "/deploy-targets": t.deployUi.navTargets, "/deployments": t.deployUi.navDeployments, "/deploy-health": t.deployUi.navHealth };
  const heading = applicationTitle(applications) ?? (isDemo ? titleSource?.label : pageTitles[pathKey]) ?? (pathname === "/storage" ? t.storageUi.title : pathname.startsWith("/services") ? t.serviceUi.services : pathname.startsWith("/i18n") ? t.i18nTitle : pathname.startsWith("/auth-providers") ? t.authUi.authentication : pathKey.startsWith("/articles/editor") ? text(pathKey.endsWith("/new") ? "admin.ui.newarticle" : "admin.ui.editarticle") : pathKey === "/articles" ? t.articles : t.home);

  return <div className="min-h-svh bg-muted/30">
    {isDemo && (
      <div role="note" className="border-b border-primary/20 bg-primary/5 px-4 py-1.5 text-center text-xs text-primary">
        {text("admin.ui.previewmodesampleinterfaceanddatachanges")}</div>
    )}
    <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r bg-background p-4 lg:flex">
      <Link href={prefix + "/"} className="mb-5 px-2 py-2.5"><Brand subtitle={t.admin} /></Link>
      {isDemo && (
        <Link href={prefix + "/articles/editor"} className="mb-6 flex items-center gap-2.5 rounded-md bg-primary px-3 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90">
          <Plus className="size-4" /><span className="flex-1">{text("admin.ui.new")}</span>
        </Link>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">{nav}</div>
      <div className="mt-auto border-t-2 px-2 pt-4">
        <p className="truncate text-sm font-medium">{user.fullName || user.account}</p>
        <p className="mt-1 text-xs text-muted-foreground">{user.type === 0 ? t.administrator : t.member}</p>
      </div>
    </aside>
    <div className="lg:pl-60">
      <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b bg-background px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild><Button variant="outline" size="icon" className="lg:hidden" aria-label={t.menu}><Menu className="size-4" /></Button></SheetTrigger>
            <SheetContent side="left" showCloseButton={false} className="w-72 p-4">
              <SheetHeader className="p-0"><SheetTitle><Brand compact /></SheetTitle><SheetDescription>{t.navigation}</SheetDescription></SheetHeader>
              <SheetClose asChild><Button aria-label={t.close} variant="ghost" size="icon" className="absolute right-3 top-3"><X className="size-4" /></Button></SheetClose>
              <div className="mt-4 min-h-0 overflow-y-auto">{nav}</div>
            </SheetContent>
          </Sheet>
          <p className="text-sm font-semibold">{heading}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Controls t={t} locale={locale} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" aria-label={text("admin.ui.accountmenu")} className="gap-2"><UserRound className="size-4" /><span className="hidden sm:inline">{user.fullName || user.account}</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup><DropdownMenuLabel>{user.account}</DropdownMenuLabel></DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link href={prefix + "/personal"}><UserRound className="size-4" />{text("admin.ui.profile2")}</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href={prefix + "/personal#help"}><HelpCircle className="size-4" />{text("admin.ui.help")}</Link></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={logout} disabled={pending}><LogOut className="size-4" />{isDemo ? text("admin.ui.exitpreview") : t.logout}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {error && <p role="alert" className="px-6 pt-4 text-sm text-destructive">{error}</p>}
      <main className="mx-auto max-w-6xl p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  </div>;
}
