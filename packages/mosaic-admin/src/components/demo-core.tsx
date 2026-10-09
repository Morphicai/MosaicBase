import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Anvil, Construction } from "lucide-react";




/** 页面级对照标注：本条页从旧后台哪页/几页合并来，决定做什么改进。 */
export function LegacyNote({ from, coverage }: { from: string; coverage: string }) {
  return <div className="rounded-md border border-dashed bg-muted/40 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
    <span className="font-medium text-foreground">旧后台对照</span>{from ? <> · <code className="rounded bg-background px-1 py-0.5 text-[11px]">{from}</code></> : null}
    {coverage ? <span className="mt-1 block sm:mt-0 sm:ml-2">→ {coverage}</span> : null}
  </div>;
}

/** 演示态统一徽标。 */
export function DemoBadge() {
  return <Badge variant="outline" className="gap-1 border-primary/40 text-primary"><Anvil className="size-3" />外观稿</Badge>;
}

/** 空状态/未实施占位卡：说明该页数据接入方向。 */
export function PendingCard({ title, detail }: { title: string; detail: string }) {
  return <Card className="border-dashed">
    <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
      <Construction className="size-6 text-muted-foreground" />
      <CardTitle className="text-base">{title}</CardTitle>
      <p className="max-w-md text-sm text-muted-foreground">{detail}</p>
    </CardContent>
  </Card>;
}

/** 宽表容器：包卡片、可横向滚动。表头/首末列统一 px-6 实现"到边线"的视觉对齐。 */
export function DataTable({ head, children }: { head: string[]; children: React.ReactNode }) {
  return <Card>
    <CardContent className="overflow-x-auto p-0">
      <Table>
        <TableHeader>
          <TableRow>
            {head.map((h, i) => (
              <TableHead key={h} className="whitespace-nowrap">{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </CardContent>
  </Card>;
}
