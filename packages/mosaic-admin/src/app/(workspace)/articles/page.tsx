import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import Link from "next/link";
import { FileText, PenLine, Plus } from "lucide-react";
import { matches } from "@optimus/permission";





import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { articleList, CoreError } from "@/lib/core";
import { redirect } from "next/navigation";
type Params = Record<string, string | string[] | undefined>;
export default async function ArticlesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const [{ t, locale }, entry, input] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  if (!entry.user) return null;
  if (!entry.user.perms.some(p => matches(p, "platform:content:read"))) return <StatusPanel t={t} kind="forbidden" />;
  const params = new URLSearchParams(Object.entries(input).flatMap(([k,v]) => typeof v === "string" ? [[k,v]] : []));
  let result;
  try { result = await articleList((await sessionToken())!, params); }
  catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={"/articles?" + params} />;
  }
  const href = (page: number) => { const query = new URLSearchParams(params); query.set("page", String(page)); return "/articles?" + query; };
  const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";
  const canWrite = entry.user.perms.some(p => matches(p, "platform:content:write"));
  return <div className="space-y-6"><div className="flex items-start justify-between gap-3"><div><h2 className="text-2xl font-semibold tracking-tight">{t.articles}</h2><p className="mt-2 text-sm text-muted-foreground">{t.contentDescription}</p></div>
    {canWrite && <Button asChild size="sm"><Link href="/articles/editor/new"><Plus className="size-4" />新建文章</Link></Button>}
  </div>
    <form action="/articles" method="get" className="flex flex-wrap items-center gap-3"><Input name="keyword" aria-label={t.keyword} placeholder={t.keyword} defaultValue={params.get("keyword") || ""} maxLength={100} className="w-full sm:w-60" />
      <select name="status" aria-label={t.status} defaultValue={params.get("status") || ""} className={selectClass}><option value="">{t.allStatus}</option>{["draft","published","archived"].map(s => <option value={s} key={s}>{t[s as "draft"]}</option>)}</select>
      <select name="language" aria-label={t.contentLanguage} defaultValue={params.get("language") || ""} className={selectClass}><option value="">{t.defaultLanguage}</option><option value="zh-CN">中文</option><option value="en-US">English</option></select>
      <Button type="submit">{t.search}</Button>
    </form>
    <Card><CardContent className="p-0">{result.items.length ? <Table><TableHeader><TableRow><TableHead className="min-w-48 pl-6">{t.title}</TableHead><TableHead>{t.status}</TableHead><TableHead>{t.contentLanguage}</TableHead><TableHead className="min-w-32">{t.updated}</TableHead><TableHead className="w-16" /></TableRow></TableHeader><TableBody>{result.items.map(item => <TableRow key={item.id}><TableCell className="max-w-sm py-4 pl-6"><span className="block truncate font-medium">{item.title || t.untitled}</span><span className="mt-1 block truncate text-xs text-muted-foreground">{item.slug}</span></TableCell><TableCell><Badge variant={item.status === "published" ? "default" : "secondary"}>{t[item.status as "draft"] || item.status}</Badge></TableCell><TableCell className="text-muted-foreground">{item.language}</TableCell><TableCell className="text-xs text-muted-foreground">{item.updateDate ? new Date(item.updateDate).toLocaleDateString(locale) : "—"}</TableCell>
<TableCell className="text-right pr-4">{canWrite && <Button size="icon" variant="ghost" asChild aria-label={`编辑 ${item.title || item.slug}`}><Link href={`/articles/editor/${item.id}`}><PenLine className="size-4" /></Link></Button>}</TableCell>
</TableRow>)}</TableBody></Table> : <div className="flex flex-col items-center gap-3 px-6 py-16 text-center"><FileText className="size-8 text-muted-foreground" /><h3 className="font-semibold">{t.empty}</h3><p className="text-sm text-muted-foreground">{t.emptyDescription}</p></div>}</CardContent></Card>
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm"><p className="text-muted-foreground">{result.total} {t.total}</p><div className="flex items-center gap-3">{result.page > 1 && <Button variant="outline" size="sm" asChild><Link href={href(result.page - 1)}>{t.previous}</Link></Button>}<span>{t.page} {result.page} / {Math.max(1,result.totalPages)}</span>{result.page < result.totalPages && <Button variant="outline" size="sm" asChild><Link href={href(result.page + 1)}>{t.next}</Link></Button>}</div></div>
  </div>;
}
