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
import { api } from "../lib/browser";

export default function LoginForm() {
    const router = useRouter();
    const [ready, setReady] = useState(false),
        [error, setError] = useState(""),
        [busy, setBusy] = useState(false);
    const [captcha, setCaptcha] = useState<{ id: string; img: string } | null>(
        null,
    );
    const refreshCaptcha = async () => {
        try {
            setCaptcha(await api("/public/captcha/img"));
        } catch {
            setError("验证码暂时无法加载，请重试");
        }
    };
    useEffect(() => {
        let active = true;
        void (async () => {
            try {
                const status = await api<{ isInitialized: boolean }>(
                    "/public/setup/status",
                );
                if (!active) return;
                if (!status.isInitialized) {
                    router.replace("/setup");
                    return;
                }
                const current = await fetch("/console-api/session", {
                    cache: "no-store",
                });
                if (current.ok) {
                    router.replace("/");
                    return;
                }
                setReady(true);
                await refreshCaptcha();
            } catch {
                if (active) setError("平台暂时无法连接，请稍后重试");
            }
        })();
        return () => {
            active = false;
        };
    }, [router]);
    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setError("");
        setBusy(true);
        const fields = new FormData(event.currentTarget);
        try {
            await api("/session", {
                method: "POST",
                body: JSON.stringify({
                    account: fields.get("account"),
                    password: fields.get("password"),
                    verifyCode: fields.get("verifyCode"),
                    captchaId: captcha?.id,
                }),
            });
            router.replace("/");
            router.refresh();
        } catch (error) {
            setError(error instanceof Error ? error.message : "登录失败");
            await refreshCaptcha();
        } finally {
            setBusy(false);
        }
    };
    return (
        <main className="grid min-h-dvh place-items-center px-5 py-10">
            <div className="w-full max-w-md">
                <div className="mb-8 flex items-center justify-center gap-3">
                    <BrandMark className="size-10 text-primary" />
                    <span className="text-2xl font-bold">Morphix</span>
                </div>
                <Card className="p-7">
                    <h1 className="text-2xl font-bold">进入你的工作空间</h1>
                    <p className="mt-2 text-sm text-muted-foreground">
                        管理内容、配置与用户。
                    </p>
                    {error && (
                        <Notice className="mt-5" role="alert">
                            {error}
                        </Notice>
                    )}
                    {ready ? (
                        <form onSubmit={submit} className="mt-7 space-y-5">
                            <div className="space-y-2">
                                <Label htmlFor="account">管理员账号</Label>
                                <Input
                                    id="account"
                                    name="account"
                                    autoComplete="username"
                                    required
                                    placeholder="输入管理员账号"
                                    disabled={busy}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="password">密码</Label>
                                <Input
                                    id="password"
                                    name="password"
                                    type="password"
                                    autoComplete="current-password"
                                    required
                                    disabled={busy}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="verifyCode">验证码</Label>
                                <div className="flex items-center gap-3">
                                    <Input
                                        id="verifyCode"
                                        name="verifyCode"
                                        inputMode="numeric"
                                        maxLength={4}
                                        minLength={4}
                                        required
                                        autoComplete="off"
                                        disabled={busy}
                                    />
                                    <button
                                        type="button"
                                        aria-label="刷新验证码"
                                        className="shrink-0 rounded-md border border-input bg-card"
                                        onClick={() => void refreshCaptcha()}
                                    >
                                        {captcha ? (
                                            <img
                                                src={captcha.img}
                                                alt="登录验证码"
                                                width={110}
                                                height={44}
                                            />
                                        ) : (
                                            <span className="px-3 text-sm">
                                                加载中
                                            </span>
                                        )}
                                    </button>
                                </div>
                            </div>
                            <Button
                                type="submit"
                                className="w-full"
                                disabled={busy || !captcha}
                            >
                                {busy ? "正在登录…" : "登录"}
                            </Button>
                        </form>
                    ) : (
                        <div className="mt-6">
                            {error ? (
                                <Button
                                    variant="outline"
                                    onClick={() => window.location.reload()}
                                >
                                    重试连接
                                </Button>
                            ) : (
                                <p
                                    role="status"
                                    className="text-sm text-muted-foreground"
                                >
                                    正在连接工作空间…
                                </p>
                            )}
                        </div>
                    )}
                </Card>
                <p className="mt-6 text-center text-xs text-muted-foreground">
                    这是管理员入口，与网站用户账号分开管理。
                </p>
            </div>
        </main>
    );
}
