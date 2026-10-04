import Link from "next/link";
import { canAny } from "@optimus/permission";
import { Badge, Button, Card } from "@optimus/design-system";
import { requireSession } from "../../lib/core";
export default async function HomePage() {
    const { user, codes } = await requireSession();
    const content = canAny({ type: "admin", codes }, ["platform:content:read"]);
    return (
        <div className="max-w-5xl">
            <p className="text-xs font-semibold tracking-widest text-primary">
                YOUR WORKSPACE
            </p>
            <h1 className="mt-3 text-3xl font-bold">
                你好，{user.fullName || user.account}
            </h1>
            <p className="mt-3 text-muted-foreground">
                从清楚的内容与状态开始，管理自己的平台。
            </p>
            <div className="mt-8 flex items-center gap-3">
                <Badge tone="positive">平台已连接</Badge>
                <span className="text-sm text-muted-foreground">
                    当前账号已通过平台验证
                </span>
            </div>
            <Card className="mt-8 p-7">
                <h2 className="text-xl font-bold">
                    {content ? "你的内容工作区" : "账号已就绪"}
                </h2>
                <p className="mt-3 max-w-xl text-sm leading-7 text-muted-foreground">
                    {content
                        ? "在内容列表查看文章及其发布状态。只有被授予的操作才会开放。"
                        : "当前账号尚未获得内容管理权限。可查看自己的账号，或联系管理员授权。"}
                </p>
                <Button asChild className="mt-6">
                    <Link href={content ? "/content" : "/account"}>
                        {content ? "查看内容" : "查看我的账号"}
                    </Link>
                </Button>
            </Card>
        </div>
    );
}
