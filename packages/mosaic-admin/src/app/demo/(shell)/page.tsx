import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Metadata } from "next";
import { FileText, Globe2, Image as ImageIcon, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";



import { demoArticles } from "@/lib/demo-data";

export const metadata: Metadata = { title: "工作台" };

const stats = [
  { label: "已发布", value: 8, delta: "+2", up: true, icon: FileText, hint: "较前 7 天" },
  { label: "草稿", value: 3, delta: "+1", up: true, icon: FileText, hint: "含 1 条待审" },
  { label: "语言覆盖", value: "87%", delta: "-3%", up: false, icon: Globe2, hint: "缺译文 3 篇" },
  { label: "媒体引用", value: 46, delta: "+6", up: true, icon: ImageIcon, hint: "本周新增 6" },
];

const statusLabel = { published: "已发布", draft: "草稿", archived: "已归档" } as const;

// 平滑双线面积图：底部按发布数、叠加按草稿数（单位：14 天 / 天）。
// 颜色即图例：emerald=已发布、amber=草稿。viewBox 固定，由容器宽度自动 scale。
function CumulativeChart() {
  const days = 14;
  const published = [1, 2, 3, 2, 4, 5, 3, 4, 5, 6, 5, 4, 6, 5];
  const drafts = [0, 1, 1, 0, 1, 2, 1, 2, 2, 1, 2, 1, 2, 1];
  const maxV = Math.max(...published, ...drafts);
  const W = 640, H = 144;
  const x = (i: number) => (i / (days - 1)) * W;
  const y = (v: number) => H - (v / maxV) * H;
  const buildLine = (series: number[]) => {
    let d = `M ${x(0)} ${y(series[0])}`;
    for (let i = 1; i < series.length; i++) {
      const cx = (x(i - 1) + x(i)) / 2;
      d += ` C ${cx} ${y(series[i - 1])}, ${cx} ${y(series[i])}, ${x(i)} ${y(series[i])}`;
    }
    return d;
  };
  const buildArea = (line: string, series: number[]) =>
    `${line} L ${x(series.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`;
  const pLine = buildLine(published), pArea = buildArea(pLine, published);
  const dLine = buildLine(drafts), dArea = buildArea(dLine, drafts);
  return <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full">
    {[0.25, 0.5, 0.75, 1].map(ratio => (
      <line key={ratio} x1="0" x2={W} y1={H * ratio} y2={H * ratio} stroke="#e5e7eb" strokeWidth="1" strokeDasharray="4 4" />
    ))}
    <path d={dArea} fill="#f59e0b" fillOpacity="0.15" />
    <path d={dLine} stroke="#f59e0b" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <path d={pArea} fill="#10b981" fillOpacity="0.15" />
    <path d={pLine} stroke="#10b981" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export default function DemoHome() {
  const latest = demoArticles.filter(a => a.language === "zh-CN").slice(0, 6);
  return (
    <div className="space-y-6">
      {/* ── dashboard-01 头部：KPI 4 张卡 ── */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(s => (
          <Card key={s.label}>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                {s.label}
                <s.icon className="size-4 text-muted-foreground" />
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-3">
              <div className="flex items-baseline gap-2">
                <div className="text-3xl font-bold tabular-nums text-foreground">{s.value}</div>
                <p className="flex items-center gap-1 text-xs">
                  {s.up
                    ? <TrendingUp className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
                    : <TrendingDown className="size-3.5 text-amber-600 dark:text-amber-400" aria-hidden />}
                  <span className={s.up ? "font-medium text-emerald-600 dark:text-emerald-400" : "font-medium text-amber-600 dark:text-amber-400"}>{s.delta}</span>
                  <span className="text-muted-foreground">· {s.hint}</span>
                </p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* ── dashboard-01 中部：Chart 占位 ── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">发布趋势</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">最近 14 天 · 按发布状态分色</p>
          </div>
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-emerald-500" />已发布</span>
            <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-amber-500" />草稿</span>
          </div>
        </CardHeader>
        <CardContent>
          <CumulativeChart />
        </CardContent>
      </Card>

      {/* ── dashboard-01 底部：数据表 ── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">最近更新的文章</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">{latest.length} 条</p>
          </div>
          <a href="/demo/articles" className="text-sm font-medium text-primary transition-colors hover:text-primary/80 hover:underline">全部文章 →</a>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">标题</TableHead>
                <TableHead>译文</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="pr-6 text-right">更新</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {latest.map(a => (
                <TableRow key={a.id}>
                  <TableCell className="py-3 pl-6">
                    <p className="truncate font-medium">{a.title}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{a.category}</p>
                  </TableCell>
                  <TableCell>{a.translation === "both" ? <Badge variant="outline">双语言</Badge> : <Badge variant="secondary">{a.translation === "missing-en" ? "缺英文" : "缺中文"}</Badge>}</TableCell>
                  <TableCell><Badge variant={a.status === "published" ? "default" : a.status === "draft" ? "secondary" : "outline"}>{statusLabel[a.status]}</Badge></TableCell>
                  <TableCell className="pr-6 text-right text-xs text-muted-foreground whitespace-nowrap">{a.updated}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
