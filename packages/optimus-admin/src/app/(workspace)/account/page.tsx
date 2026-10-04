import { Card } from "@optimus/design-system";
import { requireSession } from "../../../lib/core";
export default async function AccountPage() {
    const { user, codes } = await requireSession();
    return (
        <div className="max-w-3xl">
            <h1 className="text-3xl font-bold">我的账号</h1>
            <p className="mt-3 text-muted-foreground">
                当前登录的管理员身份与授权。
            </p>
            <Card className="mt-8 p-7">
                <dl className="grid gap-5 sm:grid-cols-[110px_1fr]">
                    <dt className="text-sm text-muted-foreground">显示名称</dt>
                    <dd>{user.fullName || user.account}</dd>
                    <dt className="text-sm text-muted-foreground">账号</dt>
                    <dd>{user.account}</dd>
                    <dt className="text-sm text-muted-foreground">邮箱</dt>
                    <dd>{user.email || "未填写"}</dd>
                    <dt className="text-sm text-muted-foreground">权限</dt>
                    <dd className="break-words text-sm">
                        {codes.includes("*")
                            ? "系统管理员"
                            : codes.length
                            ? codes.join("、")
                            : "尚未授予管理权限"}
                    </dd>
                </dl>
            </Card>
        </div>
    );
}
