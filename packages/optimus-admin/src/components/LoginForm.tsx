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
import { useAdminLanguage } from "../lib/i18n/client";
import { resolveMessage } from "../lib/i18n";

export default function LoginForm() {
    const router = useRouter();
    const { language, t } = useAdminLanguage();
    const [ready, setReady] = useState(false),
        // 存**键**而不是已翻译的文本：错误可能在界面语言切换之前就已产生，
        // 若在这里翻译好就会停在旧语言（同一次渲染里出现两种语言）。
        [errorKey, setErrorKey] = useState(""),
        [busy, setBusy] = useState(false);
    const [captcha, setCaptcha] = useState<{ id: string; img: string } | null>(
        null,
    );
    const refreshCaptcha = async () => {
        try {
            setCaptcha(await api("/public/captcha/img"));
        } catch {
            setErrorKey("$login.captcha.failed");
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
                if (active) setErrorKey("$login.offline.error");
            }
        })();
        return () => {
            active = false;
        };
    }, [router]);
    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setErrorKey("");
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
            // 服务端返回的具体原因更有信息量（例如「验证码错误」），保留它；
            // 只有没有可读消息时才退回字典里的通用提示。
            const message = error instanceof Error ? error.message : "";
            setErrorKey(message || "login.failure.default");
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
                    <h1 className="text-2xl font-bold">{t("login.title.text")}</h1>
                    <p className="mt-2 text-sm text-muted-foreground">
                        {t("login.subtitle.text")}
                    </p>
                    {errorKey && (
                        <Notice className="mt-5" role="alert">
                            {resolveMessage(errorKey, language)}
                        </Notice>
                    )}
                    {ready ? (
                        <form onSubmit={submit} className="mt-7 space-y-5">
                            <div className="space-y-2">
                                <Label htmlFor="account">{t("login.account.label")}</Label>
                                <Input
                                    id="account"
                                    name="account"
                                    autoComplete="username"
                                    required
                                    placeholder={t("login.account.placeholder")}
                                    disabled={busy}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="password">{t("login.password.label")}</Label>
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
                                <Label htmlFor="verifyCode">{t("login.captcha.label")}</Label>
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
                                        aria-label={t("login.captcha.refresh")}
                                        className="shrink-0 rounded-md border border-input bg-card"
                                        onClick={() => void refreshCaptcha()}
                                    >
                                        {captcha ? (
                                            <img
                                                src={captcha.img}
                                                alt={t("login.captcha.alt")}
                                                width={110}
                                                height={44}
                                            />
                                        ) : (
                                            <span className="px-3 text-sm">
                                                {t("login.captcha.loading")}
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
                                {busy ? t("login.submit.busy") : t("login.submit.idle")}
                            </Button>
                        </form>
                    ) : (
                        <div className="mt-6">
                            {errorKey ? (
                                <Button
                                    variant="outline"
                                    onClick={() => window.location.reload()}
                                >
                                    {t("login.offline.retry")}
                                </Button>
                            ) : (
                                <p
                                    role="status"
                                    className="text-sm text-muted-foreground"
                                >
                                    {t("login.offline.pending")}
                                </p>
                            )}
                        </div>
                    )}
                </Card>
                <p className="mt-6 text-center text-xs text-muted-foreground">
                    {t("login.footer.note")}
                </p>
            </div>
        </main>
    );
}
