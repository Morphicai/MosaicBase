import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Metadata } from "next";
import { DemoBadge, LegacyNote } from "@/components/demo-core";


export const metadata: Metadata = { title: "站点编辑器（对照）" };

export default function DemoSiteEditor() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <div className="flex items-center gap-3"><h2 className="text-2xl font-semibold tracking-tight">站点编辑器（对照）</h2><DemoBadge /></div>
        <p className="text-sm text-muted-foreground">对照只读页：站点配置最终落点在「站点」工作区；本页说明为何不再复刻旧官网编辑器。</p>
      </div>
      <LegacyNote from="/document-preview-editor" coverage="首页已是固定模板＋站点配置；可视化编辑器收敛为配置页＋预览" />
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">取舍说明</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>旧版文档可视化编辑器假设页面结构可变；本版首页采用固定模板（Hero/Features/CTA/Stats），可变的是字段而非结构。</p>
          <p>因此编辑收敛到「站点配置」；预览复用 C 端渲染输入，避免后台与前台两套实现漂移。</p>
        </CardContent>
      </Card>
    </div>
  );
}
