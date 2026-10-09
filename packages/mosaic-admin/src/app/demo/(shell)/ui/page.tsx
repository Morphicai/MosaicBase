import { Metadata } from "next";
import { DemoBadge } from "@/components/demo-core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { FileText } from "lucide-react";

export const metadata: Metadata = { title: "组件库" };

const showcase = [
  { key: "button", title: "Button" },
  { key: "badge", title: "Badge" },
  { key: "form", title: "表单 Input/Select" },
  { key: "table", title: "Table" },
  { key: "dialog", title: "Dialog" },
  { key: "tabs", title: "Tabs" },
  { key: "alert", title: "Alert / 空态" },
] as const;

export default function DemoUiShowcase() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h2 className="text-2xl font-semibold tracking-tight">组件库</h2>
        <DemoBadge />
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">展示 mosaic-admin 当前可用的 shadcn 组件（位于 <code className="rounded bg-muted px-1 py-0.5 text-xs">@/components/ui</code>）。所有变体与官方 blocks 保持一致。</p>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Button */}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Button</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <Button>主要</Button>
            <Button variant="secondary">次要</Button>
            <Button variant="outline">边框</Button>
            <Button variant="ghost">幽灵</Button>
            <Button variant="destructive">危险</Button>
            <Button size="sm">小号</Button>
          </CardContent>
        </Card>

        {/* Badge */}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Badge</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <Badge>已发布</Badge>
            <Badge variant="secondary">草稿</Badge>
            <Badge variant="outline">双语言</Badge>
            <Badge variant="destructive">异常</Badge>
          </CardContent>
        </Card>

        {/* Form */}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">表单 Input / Select</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="ui-input">输入框</Label><Input id="ui-input" placeholder="标题或关键词" /></div>
            <div className="space-y-1.5"><Label>下拉</Label>
              <Select defaultValue="">
                <SelectTrigger aria-label="状态"><SelectValue placeholder="全部状态" /></SelectTrigger>
                <SelectContent><SelectItem value="">全部状态</SelectItem><SelectItem value="p">已发布</SelectItem><SelectItem value="d">草稿</SelectItem></SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Table */}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Table</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead className="pl-6">标题</TableHead><TableHead>状态</TableHead><TableHead className="pr-6 text-right">更新</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                <TableRow><TableCell className="py-3 pl-6 font-medium">自部署指南</TableCell><TableCell><Badge>已发布</Badge></TableCell><TableCell className="pr-6 text-right text-xs text-muted-foreground">10-05</TableCell></TableRow>
                <TableRow><TableCell className="py-3 pl-6 font-medium">编辑器取舍</TableCell><TableCell><Badge variant="secondary">草稿</Badge></TableCell><TableCell className="pr-6 text-right text-xs text-muted-foreground">10-06</TableCell></TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Dialog */}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Dialog</CardTitle></CardHeader>
          <CardContent>
            <Dialog>
              <DialogTrigger asChild><Button variant="outline">打开对话框</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>删除确认</DialogTitle>
                  <DialogDescription>展示用途：被引用资源的删除提示、二次确认、危险操作的聚焦询问。</DialogDescription>
                </DialogHeader>
                <div className="flex justify-end gap-2 pt-2"><Button variant="outline">取消</Button><Button variant="destructive">删除</Button></div>
              </DialogContent>
            </Dialog>
          </CardContent>
        </Card>

        {/* Tabs */}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Tabs</CardTitle></CardHeader>
          <CardContent>
            <Tabs defaultValue="one">
              <TabsList><TabsTrigger value="one">其一</TabsTrigger><TabsTrigger value="two">其二</TabsTrigger></TabsList>
              <TabsContent value="one" className="text-sm text-muted-foreground">按主题划分的局部切换。</TabsContent>
              <TabsContent value="two" className="text-sm text-muted-foreground">表单分区、语言切换均通用此模式。</TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        {/* Alert / 空态 */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3"><CardTitle className="text-base">Alert / 空态</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Alert>
              <AlertTitle>提示</AlertTitle>
              <AlertDescription>表单保存失败、权限不足、内容撤下等场景使用此可关提示。</AlertDescription>
            </Alert>
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8 text-center">
              <FileText className="size-6 text-muted-foreground" />
              <p className="text-sm font-medium">暂无内容</p>
              <p className="text-xs text-muted-foreground">调整筛选或新建第一条记录。</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">{showcase.length} 组示例 · 与 blocks 的套法相同：Card 容器 + 组件 + 轻度说明。</p>
    </div>
  );
}
