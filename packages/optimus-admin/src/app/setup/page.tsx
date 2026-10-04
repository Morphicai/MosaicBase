"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
    BrandMark,
    Button,
    Card,
    Input,
    Label,
    Notice,
} from "@optimus/design-system";
import { api } from "../../lib/browser";
export default function SetupPage() {
    const router = useRouter();
    const [ready, setReady] = useState(false),
        [busy, setBusy] = useState(false),
        [error, setError] = useState("");
    const check = async () => {
        setError("");
        try {
            const status = await api<{
                isInitialized: boolean;
                databaseStatus: { connected: boolean };
            }>("/public/setup/status");
            if (status.isInitialized) {
                router.replace("/login");
                return;
            }
            if (!status.databaseStatus.connected)
                throw Error("数据库暂时无法连接");
            setReady(true);
        } catch (error) {
            setError(
                error instanceof Error ? error.message : "平台暂时无法连接",
            );
        }
    };
    useEffect(() => {
        void check();
    }, []);
    const initialize = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        const fields = new FormData(event.currentTarget);
        try {
            await api("/public/setup/initialize", {
                method: "POST",
                body: JSON.stringify({
                    account: fields.get("account"),
                    password: fields.get("password"),
                    fullName: fields.get("fullName"),
                    siteName: fields.get("siteName"),
                }),
            });
            router.replace("/login");
        } catch (error) {
            setError(error instanceof Error ? error.message : "安装失败");
        } finally {
            setBusy(false);
        }
    };
    return (
        <main className="mx-auto max-w-2xl px-5 py-12">
            <div className="mb-8 flex items-center gap-3">
                <BrandMark className="size-10 text-primary" />
                <span className="text-2xl font-bold">Morphix</span>
            </div>
            <Card className="p-7 sm:p-9">
                <p className="text-xs font-semibold tracking-widest text-primary">
                    WELCOME TO YOUR WORKSPACE
                </p>
                <h1 className="mt-3 text-3xl font-bold">创建你的内容平台</h1>
                <p className="mt-3 text-sm text-muted-foreground">
                    设置第一个管理员和站点名称，即可开始使用。
                </p>
                {error && (
                    <Notice role="alert" className="mt-5">
                        {error}
                    </Notice>
                )}
                {ready ? (
                    <form onSubmit={initialize} className="mt-8 space-y-5">
                        <div className="space-y-2">
                            <Label htmlFor="setup-account">管理员账号</Label>
                            <Input
                                id="setup-account"
                                name="account"
                                minLength={5}
                                maxLength={20}
                                autoComplete="username"
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="setup-password">管理员密码</Label>
                            <Input
                                id="setup-password"
                                name="password"
                                type="password"
                                minLength={6}
                                autoComplete="new-password"
                                required
                            />
                        </div>
                        <div className="grid gap-5 sm:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="setup-name">显示名称</Label>
                                <Input
                                    id="setup-name"
                                    name="fullName"
                                    maxLength={30}
                                    defaultValue="管理员"
                                    required
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="setup-site">站点名称</Label>
                                <Input
                                    id="setup-site"
                                    name="siteName"
                                    maxLength={100}
                                    defaultValue="我的站点"
                                    required
                                />
                            </div>
                        </div>
                        <Button
                            type="submit"
                            disabled={busy}
                            className="w-full"
                        >
                            {busy ? "正在创建…" : "创建工作空间"}
                        </Button>
                    </form>
                ) : (
                    <div className="mt-6">
                        {error ? (
                            <Button
                                variant="outline"
                                onClick={() => void check()}
                            >
                                重试连接
                            </Button>
                        ) : (
                            <p role="status">正在检查安装状态…</p>
                        )}
                    </div>
                )}
            </Card>
        </main>
    );
}
