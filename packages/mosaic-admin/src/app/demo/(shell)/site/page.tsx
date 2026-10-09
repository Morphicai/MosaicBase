import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Metadata } from "next";
import { Globe2, Save } from "lucide-react";
import { DemoBadge, LegacyNote } from "@/components/demo-core";






import { demoSiteCopy } from "@/lib/demo-data";

export const metadata: Metadata = { title: "站点配置" };

export default function DemoSite() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3"><h2 className="text-2xl font-semibold tracking-tight">站点配置</h2><DemoBadge /></div>
          <p className="text-sm text-muted-foreground">品牌、导航/页脚、SEO、语言合为单一工作区；每项字段标明生效范围。</p>
        </div>
        <Button><Save className="size-4" />保存</Button>
      </div>
      <LegacyNote from="document + document-preview-editor + config_center" coverage="三个旧页合并；按语言分 Tab 管理文案；独立「官网编辑器」退役，预览改在同一工作区" />
      <Tabs defaultValue="brand">
        <TabsList>
          <TabsTrigger value="brand">品牌</TabsTrigger>
          <TabsTrigger value="navigation">导航与页脚</TabsTrigger>
          <TabsTrigger value="seo">SEO <Globe2 className="size-3.5" /></TabsTrigger>
        </TabsList>
        <TabsContent value="brand" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">站点品牌 <Badge variant="secondary">按语言</Badge></CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <Tabs defaultValue="zh">
                  <TabsList className="w-full"><TabsTrigger value="zh" className="flex-1">中文</TabsTrigger><TabsTrigger value="en" className="flex-1">English</TabsTrigger></TabsList>
                  {(["zh", "en"] as const).map(l => (
                    <TabsContent key={l} value={l} className="mt-3 space-y-3">
                      <div className="space-y-1.5"><Label>站点名称</Label><Input defaultValue={l === "zh" ? "Mosaic Base 示例站" : "Mosaic Base Demo"} /></div>
                      <div className="space-y-1.5"><Label>主页标题</Label><Input defaultValue={l === "zh" ? demoSiteCopy.home[1].zh : demoSiteCopy.home[1].en} /></div>
                      <div className="space-y-1.5"><Label>主页介绍</Label><textarea rows={2} className="flex w-full rounded-md border bg-background px-3 py-2 text-sm" defaultValue={l === "zh" ? demoSiteCopy.home[2].zh : demoSiteCopy.home[2].en} /></div>
                    </TabsContent>
                  ))}
                </Tabs>
                <p className="text-xs text-muted-foreground">生效范围：匿名首页与博客页首 HTML · 60 秒内容生效窗口</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">标识与图标 <Badge variant="outline">不分语言</Badge></CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-4">
                  <div className="flex size-20 items-center justify-center rounded-md border bg-muted/40 text-sm font-semibold text-primary">M</div>
                  <div className="space-y-1.5 text-sm"><Button variant="outline" size="sm">更换 Logo</Button><p className="text-xs text-muted-foreground">svg / png，≤ 512KB；浏览器图标由此生成</p></div>
                </div>
                <p className="text-xs text-muted-foreground">生效范围：页头、登录、favicon、安装清单；部署者自定义优先于产品默认</p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
        <TabsContent value="navigation" className="space-y-4">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">主导航 <Badge variant="outline">按语言</Badge></CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {demoSiteCopy.navigation.map((n, i) => (
                <div key={i} className="flex items-center gap-3 rounded-md bg-muted/30 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">{i + 1}.</span><span className="font-medium">{n.label}</span>
                  <code className="ml-auto rounded bg-background px-1.5 py-0.5 text-xs text-muted-foreground">{n.href}</code>
                </div>
              ))}
              <p className="pt-2 text-xs text-muted-foreground">危险地址（javascript: 等）在服务端拒绝；生效范围：匿名页首 HTML</p>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="seo" className="space-y-3">
          {demoSiteCopy.seo.map(s => (
            <div key={s.field} className="rounded-md bg-muted/30 px-4 py-3">
              <p className="text-sm font-medium">{s.field}</p>
              <p className="mt-1 text-sm text-muted-foreground">{s.value}</p>
            </div>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
