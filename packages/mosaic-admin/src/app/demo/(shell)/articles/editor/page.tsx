import { Metadata } from "next";
import { ChevronDown, Eye, FileCode2, History, ImagePlus, Save, SendHorizonal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LegacyNote } from "@/components/demo-core";







export const metadata: Metadata = { title: "文章编辑器" };

export default function DemoEditor() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">编辑器</h2>
          <p className="text-sm text-muted-foreground">内容围绕语言与译文组工作；发布前走与 C 端同一渲染输入的真实预览。</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline"><Save className="size-4" />保存草稿</Button>
          <Button variant="outline"><Eye className="size-4" />预览</Button>
          <Button><SendHorizonal className="size-4" />发布<ChevronDown className="size-3.5 opacity-70" /></Button>
        </div>
      </div>
      <LegacyNote from="/articles/create + /articles/edit/:id" coverage="Quill → Tiptap；新增语言 Tabs 与译文组关联；版本/日志移入右侧栏；离开未保存拦截" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardContent className="space-y-5 p-6">
              <div className="space-y-2">
                <Label htmlFor="title">标题</Label>
                <Input id="title" defaultValue="编辑器为什么换 Tiptap" maxLength={200} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="summary">摘要</Label>
                <textarea id="summary" rows={3} className="flex w-full rounded-md border bg-background px-3 py-2 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" defaultValue="React 19 与内容 schema 的约束，决定了编辑器不能只升级视觉。" />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>正文</Label>
                  <Button size="sm" variant="ghost" className="gap-1.5"><FileCode2 className="size-3.5" />源码</Button>
                </div>
                <div className="min-h-72 space-y-3 rounded-md border bg-muted/20 p-5 text-sm leading-relaxed">
                  <p className="text-muted-foreground/60">正文编辑区占位。接入真实 Tiptap 后，此处展示受控 schema 渲染的正文：标题、段落、列表、链接、插图。</p>
                  <div className="flex items-center gap-2 rounded-md border border-dashed bg-background px-3 py-2 text-xs text-muted-foreground">
                    <ImagePlus className="size-4" />插入图片 → 打开媒体选择器（M4）
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">封面与 SEO</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
                <div className="flex size-32 items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground">封面预览</div>
                <div className="space-y-3">
                  <div className="space-y-1.5"><Label htmlFor="seo-title">SEO 标题</Label><Input id="seo-title" placeholder="默认取标题" /></div>
                  <div className="space-y-1.5"><Label htmlFor="seo-desc">SEO 描述</Label><Input id="seo-desc" placeholder="默认取摘要" /></div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
        {/* 右侧设置：头一张（语言与译文）高权重，后两张默认低权重 */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">语言与译文</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <Tabs defaultValue="zh">
                <TabsList className="w-full">
                  <TabsTrigger value="zh" className="flex-1">中文</TabsTrigger>
                  <TabsTrigger value="en" className="flex-1">English<Badge variant="secondary" className="ml-1">缺</Badge></TabsTrigger>
                </TabsList>
                <TabsContent value="zh" className="text-sm text-muted-foreground">当前编辑中文版本，语言为 zh-CN。</TabsContent>
                <TabsContent value="en" className="text-sm text-muted-foreground">尚未创建英文译文。创建后与本篇共享译文组 g-editor。</TabsContent>
              </Tabs>
              <div className="rounded-md border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
                译文组：<code className="rounded bg-background px-1 py-0.5">g-editor</code>。同组文章各语言独立发布；未发布语言不进匿名索引。
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base text-muted-foreground">设置</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="space-y-1.5"><Label htmlFor="slug">Slug</Label><Input id="slug" defaultValue="why-tiptap" /></div>
              <div className="space-y-1.5"><Label htmlFor="category">分类</Label>
                <select id="category" className="h-9 w-full rounded-md border bg-background px-2 text-sm" defaultValue="tech"><option value="tech">技术笔记</option><option>产品更新</option><option>部署</option></select>
                <p className="text-xs text-muted-foreground">分类限制：封面 ≤ 3 张 · 版本 ≤ 10 个</p>
              </div>
              <div className="space-y-1.5"><Label htmlFor="weight">排序权重</Label><Input id="weight" type="number" defaultValue={0} /></div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base text-muted-foreground flex items-center gap-2"><History className="size-4" />版本与日志</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between"><span className="text-muted-foreground">当前</span><Badge variant="secondary">草稿 v3</Badge></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">对外</span><Badge>已发布 v2</Badge></div>
              <p className="text-xs text-muted-foreground">编辑已发布内容会另存为新草稿；发布后匿名访问更新为新版本。</p>
            </CardContent>
          </Card>
        </div>
      </div>
      {/* Sticky footer：保存/发布操作栏 */}
      <div className="sticky bottom-4 left-0 right-0 z-10 -mx-6 -mb-6 mt-8 rounded-xl border bg-background/95 px-6 py-3 shadow-md backdrop-blur-sm lg:-mx-8 lg:px-8">
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">已自动保存草稿 · 当前：草稿 v3</p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm">预览</Button>
            <Button variant="outline" size="sm">保存草稿</Button>
            <Button size="sm">发布</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
