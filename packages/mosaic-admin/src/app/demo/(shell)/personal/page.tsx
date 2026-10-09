import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Metadata } from "next";
import { HelpCircle, Lock, Save, UserRound } from "lucide-react";
import { DemoBadge, LegacyNote } from "@/components/demo-core";





export const metadata: Metadata = { title: "个人与帮助" };

export default function DemoPersonal() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <div className="flex items-center gap-3"><h2 className="text-2xl font-semibold tracking-tight">个人与帮助</h2><DemoBadge /></div>
        <p className="text-sm text-muted-foreground">资料与密码、使用说明；合入右上角头像菜单。</p>
      </div>
      <LegacyNote from="/sys/profile + /help" coverage="两个旧页合并；帮助按新信息结构重写，不再沿用旧 help 静态文本" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><UserRound className="size-4" />个人资料</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5"><Label>账号</Label><Input defaultValue="demo" disabled /></div>
            <div className="space-y-1.5"><Label>姓名</Label><Input defaultValue="预览超管" /></div>
            <div className="space-y-1.5"><Label>邮箱</Label><Input type="email" placeholder="name@example.com" /></div>
            <div className="flex justify-end"><Button size="sm"><Save className="size-3.5" />保存</Button></div>
          </CardContent>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><Lock className="size-4" />修改密码</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5"><Label>当前密码</Label><Input type="password" autoComplete="current-password" /></div>
              <div className="space-y-1.5"><Label>新密码</Label><Input type="password" autoComplete="new-password" /></div>
              <div className="space-y-1.5"><Label>确认新密码</Label><Input type="password" autoComplete="new-password" /></div>
              <div className="flex justify-end"><Button size="sm" variant="outline">更新</Button></div>
            </CardContent>
          </Card>
          <Card id="help" className="scroll-mt-20">
            <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><HelpCircle className="size-4" />使用说明</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>工作台：站点健康与待办聚合。</p>
              <p>内容：按语言与译文管理文章；发布走真实预览。</p>
              <p>站点：品牌、导航、SEO 按语言维护；60 秒内容生效。</p>
              <p>用户与访问：角色三档授权；认证按 来源→连接→凭据→发布。</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
