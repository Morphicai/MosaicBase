import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { interfaceText } from "@/lib/interface-text";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import Link from "next/link";
import { FileText, PenLine, Plus } from "lucide-react";
import { matches } from "@mosaic-base/permission";





import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { articleList, categoryTree, siteLanguages, CoreError } from "@/lib/core";
import { redirect } from "next/navigation";
type Params = Record<string, string | string[] | undefined>;
export default async function ArticlesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const [{ t, locale }, entry, input] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  const text = interfaceText(t);
  if (!entry.user) return null;
  if (!entry.user.perms.some(p => matches(p, "platform:content:read"))) return <StatusPanel t={t} kind="forbidden" />;
  const params = new URLSearchParams(Object.entries(input).flatMap(([k,v]) => typeof v === "string" ? [[k,v]] : []));
  for (const key of ["status", "categoryCode"]) if (params.get(key) === "all") params.delete(key);
  if (params.get("language") === "*") params.delete("language");
  let result, categories;
  const languages = await siteLanguages();
  const langLabel = (code: string) => ({ "zh-CN": "中文", "en-US": "English" } as Record<string, string>)[code] ?? code;
  try { const token = (await sessionToken())!; [result, categories] = await Promise.all([articleList(token, params), categoryTree(token)]); }
  catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={"/articles?" + params} />;
  }
  const categoryOptions: { code: string; name: string }[] = [];
  const walkCategories = (items: typeof categories.items, depth = 0) => { for (const category of items) { categoryOptions.push({ code: category.code, name: "　".repeat(depth) + category.name }); if (category.children?.length) walkCategories(category.children, depth + 1); } };
  walkCategories(categories.items);
  const href = (page: number) => { const query = new URLSearchParams(params); query.set("page", String(page)); return "/articles?" + query; };
  const canWrite = entry.user.perms.some(p => matches(p, "platform:content:write"));
  const filtered = ["keyword", "status", "language", "categoryCode"].some(key => Boolean(params.get(key)));
  return <div className="space-y-6">
    <WorkspacePageHeading title={t.articles} description={t.contentDescription} actions={
      canWrite && <Button asChild size="sm"><Link href="/articles/editor/new"><Plus className="size-4" />{text("admin.ui.newarticle")}</Link></Button>
    } />
    <form action="/articles" method="get" className="flex flex-wrap items-center gap-3"><Input name="keyword" aria-label={t.keyword} placeholder={t.keyword} defaultValue={params.get("keyword") || ""} maxLength={100} className="w-full sm:w-60" />
      <Select name="status" defaultValue={params.get("status") || "all"}><SelectTrigger aria-label={t.status} className="w-auto min-w-36"><SelectValue /></SelectTrigger><SelectContent position="popper"><SelectItem value="all">{t.allStatus}</SelectItem>{["draft","published","archived"].map(s => <SelectItem value={s} key={s}>{t[s as "draft"]}</SelectItem>)}</SelectContent></Select>
      <Select name="language" defaultValue={params.get("language") || "*"}><SelectTrigger aria-label={t.contentLanguage} className="w-auto min-w-36"><SelectValue /></SelectTrigger><SelectContent position="popper"><SelectItem value="*">{t.allLanguages}</SelectItem>{languages.enabledLanguages.map(code => <SelectItem value={code} key={code}>{langLabel(code)}</SelectItem>)}</SelectContent></Select>
      <Select name="categoryCode" defaultValue={params.get("categoryCode") || "all"}><SelectTrigger aria-label={text("admin.ui.categories")} className="w-auto min-w-36"><SelectValue /></SelectTrigger><SelectContent position="popper"><SelectItem value="all">{text("admin.content.allcategories")}</SelectItem>{categoryOptions.map(category => <SelectItem value={category.code} key={category.code}>{category.name}</SelectItem>)}</SelectContent></Select>
      <Button type="submit">{t.search}</Button>
    </form>
    <Card><CardContent className="p-0">{result.items.length ? <Table><TableHeader><TableRow><TableHead className="min-w-48 pl-6">{t.title}</TableHead><TableHead>{t.status}</TableHead><TableHead>{t.contentLanguage}</TableHead><TableHead className="min-w-40">{text("admin.ui.translations")}</TableHead><TableHead className="min-w-32">{t.updated}</TableHead><TableHead className="w-16" /></TableRow></TableHeader><TableBody>{result.items.map(item => <TableRow key={item.id}><TableCell className="max-w-sm py-4 pl-6"><span className="block truncate font-medium">{item.title || t.untitled}</span><span className="mt-1 block truncate text-xs text-muted-foreground">{item.slug}</span></TableCell><TableCell><Badge variant={item.status === "published" ? "default" : "secondary"}>{t[item.status as "draft"] || item.status}</Badge></TableCell><TableCell className="text-muted-foreground">{langLabel(item.language)}</TableCell><TableCell><div className="flex flex-wrap gap-1.5" aria-label={text("admin.ui.translationstatusbylanguage")}>{languages.enabledLanguages.map(code => {
        const tr = item.translations.find(x => x.language === code);
        const state = tr ? ({ published: text("admin.ui.published"), draft: text("admin.ui.draft"), archived: text("admin.ui.withdrawn") } as Record<string, string>)[tr.status] ?? tr.status : text("admin.ui.missing");
        const tone = !tr ? "border-dashed text-muted-foreground"
          : tr.status === "published" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : tr.status === "draft" ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "text-muted-foreground";
        const cls = "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] leading-4 " + tone;
        return tr
          ? <Link key={code} href={`/articles/editor/${tr.id}`} className={cls + " hover:opacity-80"} title={`${langLabel(code)}：${state}`}>{langLabel(code)} · {state}</Link>
          : <Link key={code} href={`/articles/editor/${item.id}`} className={cls + " hover:bg-accent"} title={text("admin.ui.missingopenthesourcearticletocreate", {value: langLabel(code)})}>{langLabel(code)} {text("admin.ui.missing2")}</Link>;
      })}</div></TableCell><TableCell className="text-xs text-muted-foreground">{item.updateDate ? new Date(item.updateDate).toLocaleDateString(locale) : "—"}</TableCell>
<TableCell className="text-right pr-4">{canWrite && <Button size="icon" variant="ghost" asChild aria-label={text("admin.ui.edit2", {value: item.title || item.slug})}><Link href={`/articles/editor/${item.id}`}><PenLine className="size-4" /></Link></Button>}</TableCell>
</TableRow>)}</TableBody></Table> : <EmptyState className="mx-6" icon={<FileText />} title={filtered ? text("admin.ui.nomatchingrecords") : t.empty} description={filtered ? t.emptyDescription : undefined} />}</CardContent></Card>
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm"><p className="text-muted-foreground">{result.total} {t.total}</p><div className="flex items-center gap-3">{result.page > 1 && <Button variant="outline" size="sm" asChild><Link href={href(result.page - 1)}>{t.previous}</Link></Button>}<span>{t.page} {result.page} / {Math.max(1,result.totalPages)}</span>{result.page < result.totalPages && <Button variant="outline" size="sm" asChild><Link href={href(result.page + 1)}>{t.next}</Link></Button>}</div></div>
  </div>;
}
