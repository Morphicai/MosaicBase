"use client";
import { useInterfaceText } from "@/components/providers";
import type { EmbedEntry } from "@/lib/embed";
import { Button } from "@/components/ui/button";
import { EntityIcon } from "@/components/ui/entity-icon";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Blocks, ContactRound, Database, Fingerprint, GitBranch, HardDrive, HelpCircle, History, KeyRound, LayoutDashboard, LogOut, Mail, Menu, Network, Plug, Plus, Rocket, Send, ServerCog, ShieldCheck, ShoppingCart, UserRound, UsersRound, X, type LucideIcon } from "lucide-react";
import { matches } from "@mosaic-base/permission";
import { Brand } from "./brand";
import { Controls } from "./controls";
import { commerceBase, CommerceRouteContext, type CommerceRouteApp } from "./commerce-navigation";
import { commerceSections } from "@/lib/commerce-sections";
import { DEMO_GROUPS, demoEntry } from "@/lib/demo-catalog";
import type { AdminSelf } from "@/lib/contracts";
import type { Dictionary } from "@/lib/dictionary";
import { CONTENT_MODEL_LIST_PATH, CONTENT_MODELS_PATH } from "@/lib/content-models-contract";
import { CONTENT_NAVIGATION, visibleContentNavigation } from "@/lib/content-navigation";
import { allowsMessagingSection, MESSAGING_SECTIONS, messagingHref, type MessagingSection } from "@/lib/messaging-navigation";

/** 由内容模型的定义声明的导航分组（标签已按界面语言选好）。 */
export type ContentMenuEntry = { group: string; label: string; items: { href: string; label: string; icon?: string }[] };
type Props = { user: AdminSelf; t: Dictionary; applications?: EmbedEntry[]; contentMenus?: ContentMenuEntry[]; systemIcons?: Record<string, string>; showContentCatalog?: boolean; canManageContentModels?: boolean; homeSettingsEnabled?: boolean; commerceEnabled?: boolean; locale: string; children: React.ReactNode };
type NavigationCopy = Dictionary["workspaceNav"];
type NavItem = {
  href: string;
  label: keyof NavigationCopy["items"];
  icon: LucideIcon;
} & ({ permission: string | readonly string[] } | { superAdmin: true });

const messagingIcons: Record<MessagingSection, LucideIcon> = {
  providers: Plug, send: Send, records: History,
};

const NAV_GROUPS = [
  {
    label: "content",
    items: CONTENT_NAVIGATION,
  },
  {
    label: "delivery",
    items: [
      { href: "/repositories", label: "repositories", icon: GitBranch, permission: "platform:deploy:read" },
      { href: "/deploy-targets", label: "targets", icon: ServerCog, permission: "platform:deploy:read" },
      { href: "/deployments", label: "deployments", icon: Rocket, permission: "platform:deploy:read" },
    ],
  },
  {
    label: "access",
    items: [
      { href: "/users", label: "operators", icon: ContactRound, permission: "platform:user:read" },
      { href: "/roles", label: "roles", icon: ShieldCheck, permission: "platform:role:read" },
      { href: "/client-users", label: "siteUsers", icon: UsersRound, permission: "platform:client-user:read" },
      { href: "/auth-providers", label: "authentication", icon: Fingerprint, superAdmin: true },
    ],
  },
  {
    label: "operations",
    items: [
      { href: "/services", label: "services", icon: Network, permission: ["platform:service:read", "platform:mf:read"] },
      { href: "/messaging", label: "messaging", icon: Mail, permission: "platform:messaging:read" },
      { href: "/storage", label: "storage", icon: HardDrive, permission: "platform:storage:read" },
      { href: "/secrets", label: "secrets", icon: KeyRound, permission: "platform:secrets:read" },
    ],
  },
] as const satisfies readonly { label: keyof NavigationCopy["groups"]; items: readonly NavItem[] }[];

export function WorkspaceShell({ applications = [], contentMenus = [], systemIcons = {}, showContentCatalog = false, canManageContentModels = false, homeSettingsEnabled = false, commerceEnabled = false, user, t, locale, children }: Props) {
  const text = useInterfaceText();
  const pathname = usePathname(), router = useRouter();
  const searchParams = useSearchParams();
  const [commerceApp, setCommerceApp] = useState<CommerceRouteApp | null>(null);
  const commerceRoute = pathname.startsWith(commerceBase + "/");
  const isDemo = pathname.startsWith("/demo");
  const fullWorkspace = pathname.startsWith("/embed/");
  const prefix = isDemo ? "/demo" : "";
  const modelListActive = pathname === CONTENT_MODEL_LIST_PATH || pathname.startsWith(`${CONTENT_MODEL_LIST_PATH}/`);
  const messagingActive = pathname === "/messaging" || pathname.startsWith("/messaging/");
  const [open, setOpen] = useState(false), [error, setError] = useState(""), [pending, setPending] = useState(false);

  const canSee = (item: NavItem) => "permission" in item
    ? user.perms.some(permission => (typeof item.permission === "string" ? [item.permission] : item.permission)
      .some(required => matches(permission, required)))
    : user.type === 0;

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

  function renderItem(href: string, label: string, Icon: LucideIcon, active: boolean, icon?: string | null) {
    const path = prefix + href.split("#")[0];
    // Commerce prefetch renders an authenticated fragment before the user navigates.
    const inCommerce = path.startsWith(commerceBase + "/");
    const prefetch = inCommerce || href === "/embed/order-service" ? false : undefined;
    const currentApp = inCommerce && pathname.startsWith(commerceBase + "/")
      ? searchParams.get("app") ?? commerceApp?.appKey
      : undefined;
    const search = currentApp && currentApp !== commerceApp?.defaultApp
      ? "?" + new URLSearchParams({ app: currentApp }).toString()
      : "";
    return <Link key={href} href={path + search} prefetch={prefetch} onClick={() => setOpen(false)} aria-current={active ? (pathname === path ? "page" : "location") : undefined}
      className={"relative flex min-h-9 items-center gap-2.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring " + (active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}>
      {active && <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-primary" aria-hidden />}
      {icon !== undefined ? <EntityIcon size="xs" name={label} icon={icon} /> : <Icon aria-hidden className="size-4 shrink-0" />}
      <span>{label}</span>
    </Link>;
  }

  function renderGroup(label: string, items: React.ReactNode, key = label) {
    return <section key={key} aria-label={label}>
      <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">{label}</h2>
      <div className="space-y-0.5">{items}</div>
    </section>;
  }

  /** 内容模型的入口来自模型定义里的菜单声明，不是写死的导航项。 */
  function renderContentMenus(groups: ContentMenuEntry[]): React.ReactNode {
    return groups.map(group => renderGroup(group.label, group.items.map(item =>
      renderItem(item.href, item.label, Blocks, pathname === item.href || pathname.startsWith(item.href + "/"), item.icon ?? null),
    ), `content:${group.group}`));
  }

  function renderApplications(entries: EmbedEntry[], depth = 0): React.ReactNode {
    return entries.map(entry => <div key={entry.key} className="space-y-1">
      <div style={{ paddingLeft: depth * 12 }}>
        {entry.embedUrl
          ? renderItem(`/embed/${entry.key}`, entry.menuTitle, entry.key === "order-service" ? ShoppingCart : Blocks, pathname.startsWith(`/embed/${entry.key}/`))
          : <p className="px-3 text-xs text-muted-foreground">{entry.menuTitle}</p>}
      </div>
      {commerceEnabled && entry.key === "order-service" && entry.embedUrl && <div className="ml-3 space-y-0.5 border-l pl-3">
        {commerceSections.filter(({ permission }) => user.perms.some(held => matches(held, `order-service:${permission}`)))
          .map(({ key, label }) => renderItem(`/commerce/${key}`, label, ShoppingCart, pathname === `/commerce/${key}`))}
      </div>}
      {renderApplications(entry.children || [], depth + 1)}
    </div>);
  }

  function applicationTitle(entries: EmbedEntry[]): string | undefined {
    for (const entry of entries) {
      if (entry.key === "order-service" && pathname.startsWith("/commerce/")) return entry.menuTitle;
      if (pathname === `/embed/${entry.key}` || pathname.startsWith(`/embed/${entry.key}/`)) return entry.menuTitle;
      const title = applicationTitle(entry.children || []);
      if (title) return title;
    }
  }

  const nav = (
    <nav aria-label={t.navigation} className="space-y-4">
      {renderItem("/", t.home, LayoutDashboard, pathname === prefix + "/")}
      {isDemo
        ? DEMO_GROUPS.map(group => (
          <div key={group.key} className="space-y-1">
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">{group.label}</p>
            {group.entries.map(item => renderItem(item.href, item.label, item.icon, pathname === prefix + item.href.split("#")[0]))}
          </div>
        ))
        : (
          <>
            {NAV_GROUPS.map(group => {
              const items: readonly NavItem[] = group.items;
              const isContent = group.label === "content";
              const visibleItems = isContent ? visibleContentNavigation(user, homeSettingsEnabled) : items.filter(canSee);
              const showModelList = isContent && canManageContentModels;
              const showCatalog = isContent && showContentCatalog;
              const showModelMenus = isContent && contentMenus.length > 0;
              if (!visibleItems.length && !showModelList && !showCatalog && !showModelMenus) return null;
              return renderGroup(t.workspaceNav.groups[group.label], <>
                {visibleItems.map(item => item.href === "/messaging" ? <div key={item.href} className="space-y-1">
                  {renderItem(item.href, t.workspaceNav.items[item.label], item.icon, messagingActive, systemIcons[item.href])}
                  {messagingActive && <div className="ml-4 space-y-0.5 border-l pl-2">
                    {MESSAGING_SECTIONS.filter(section => allowsMessagingSection(user.perms, section))
                      .map(section => renderItem(messagingHref(section.key), locale.startsWith("zh") ? section.zh : section.en,
                        messagingIcons[section.key], pathname === messagingHref(section.key)))}
                  </div>}
                </div> : renderItem(item.href, t.workspaceNav.items[item.label], item.icon, pathname === item.href || pathname.startsWith(item.href + "/"), systemIcons[item.href]))}
                {showModelList && renderItem(CONTENT_MODEL_LIST_PATH, text("admin.content.models.heading"), Database, modelListActive)}
                {showCatalog && renderItem(CONTENT_MODELS_PATH, text("admin.content.index.catalog"), Blocks, pathname === CONTENT_MODELS_PATH)}
                {showModelMenus && <div className="space-y-2 pt-2">{renderContentMenus(contentMenus)}</div>}
              </>);
            })}
            {applications.length > 0 && renderGroup(t.workspaceNav.groups.applications, renderApplications(applications))}
          </>
        )}
    </nav>
  );

  const pathKey = pathname.replace(/^\/demo/, "") || "/";
  const titleSource = demoEntry(pathKey);
  const pageTitles: Record<string, string> = { "/personal": text("admin.account.title"), "/": t.home, "/users": text("admin.ui.operatoraccounts"), "/roles": text("admin.ui.roles"), "/client-users": text("admin.ui.clientusers"), "/categories": text("admin.ui.categories"), "/media": text("admin.ui.medialibrary"), "/site": text("admin.ui.sitesettings"), "/deploy-targets": t.deployUi.navTargets, "/deployments": t.deployUi.navDeployments, "/deploy-health": t.deployUi.navHealth, [CONTENT_MODELS_PATH]: text("admin.content.index.catalog") };
  const navPath = messagingActive ? "/messaging" : pathKey.startsWith("/secrets/") ? "/secrets" : pathKey;
  const navItem = NAV_GROUPS.flatMap((group): readonly NavItem[] => group.items).find(item => item.href === navPath);
  const heading = applicationTitle(applications) ?? (isDemo ? titleSource?.label : navItem && t.workspaceNav.items[navItem.label]) ?? pageTitles[pathKey] ?? (pathKey.startsWith(CONTENT_MODELS_PATH) ? text("admin.content.heading") : undefined) ?? (pathKey.startsWith("/articles/editor") ? text(pathKey.endsWith("/new") ? "admin.ui.newarticle" : "admin.ui.editarticle") : t.home);

  return <div className="min-h-svh bg-muted/30">
    {isDemo && (
      <div role="note" className="border-b border-primary/20 bg-primary/5 px-4 py-1.5 text-center text-xs text-primary">
        {text("admin.ui.previewmodesampleinterfaceanddatachanges")}</div>
    )}
    <aside className={`fixed inset-y-0 left-0 ${fullWorkspace ? "flex" : "hidden lg:flex"} w-60 flex-col border-r bg-background p-4`}>
      <Link href={prefix + "/"} className="mb-3 px-2 py-2.5"><Brand subtitle={t.admin} /></Link>
      {isDemo && (
        <Link href={prefix + "/articles/editor"} className="mb-6 flex items-center gap-2.5 rounded-md bg-primary px-3 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90">
          <Plus className="size-4" /><span className="flex-1">{text("admin.ui.new")}</span>
        </Link>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">{nav}</div>
      <div className="shrink-0 border-t px-2 pt-3">
        <p className="truncate text-sm font-medium">{user.fullName || user.account}</p>
        <p className="mt-1 text-xs text-muted-foreground">{user.type === 0 ? t.administrator : t.member}</p>
      </div>
    </aside>
    <div className={fullWorkspace ? "flex h-svh min-w-0 flex-col pl-60" : "lg:pl-60"}>
      <header className="sticky top-0 z-20 flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-background px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild><Button variant="outline" size="icon" className={fullWorkspace ? "hidden" : "lg:hidden"} aria-label={t.menu}><Menu className="size-4" /></Button></SheetTrigger>
            <SheetContent side="left" showCloseButton={false} className="w-72 p-4">
              <SheetHeader className="p-0"><SheetTitle><Brand compact /></SheetTitle><SheetDescription>{t.navigation}</SheetDescription></SheetHeader>
              <SheetClose asChild><Button aria-label={t.close} variant="ghost" size="icon" className="absolute right-3 top-3"><X className="size-4" /></Button></SheetClose>
              <div className="mt-4 min-h-0 overflow-y-auto">{nav}</div>
            </SheetContent>
          </Sheet>
          <p className="text-sm font-semibold">{heading}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {commerceRoute && pathname !== commerceBase + "/settings" && commerceApp?.appKey && commerceApp.apps.length > 1 &&
            <Select value={commerceApp.appKey} onValueChange={app => {
              router.push(pathname + "?" + new URLSearchParams({ app }));
            }}>
              <SelectTrigger aria-label={locale.startsWith("zh") ? "Commerce 应用" : "Commerce application"} className="w-auto min-w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>{commerceApp.apps.map(app => <SelectItem key={app} value={app}>{app}</SelectItem>)}</SelectContent>
            </Select>}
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
      <main className={fullWorkspace ? "relative min-h-0 flex-1 overflow-auto" : "mx-auto max-w-6xl p-4 sm:p-6 lg:p-8"}><CommerceRouteContext.Provider value={setCommerceApp}>{children}</CommerceRouteContext.Provider></main>
    </div>
  </div>;
}
