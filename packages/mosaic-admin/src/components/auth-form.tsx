"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";




import type { Dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
type Captcha = { id: string; img: string };
export function AuthForm({ mode, t }: { mode: "setup" | "login"; t: Dictionary }) {
  const text = interfaceText(t);
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [captcha, setCaptcha] = useState<Captcha | null>(null);
  const [captchaPending, setCaptchaPending] = useState(false);
  const refreshCaptcha = useCallback(async () => {
    setCaptchaPending(true);
    try {
      const response = await fetch("/api/captcha", { cache: "no-store" });
      if (!response.ok) throw Error();
      setCaptcha(await response.json());
    } catch { setCaptcha(null); setError(t.unavailable); } finally { setCaptchaPending(false); }
  }, [t.unavailable]);
  useEffect(() => { if (mode === "login") void refreshCaptcha(); }, [mode, refreshCaptcha]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError("");
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    if (mode === "setup") {
      if (values.password !== values.confirmPassword) {
        setError(text("admin.setup.passwordmismatch")); setPending(false); return;
      }
      delete values.confirmPassword;
    }
    if (mode === "login") values.captchaId = captcha?.id || "";
    try {
      const response = await fetch(mode === "setup" ? "/api/setup" : "/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      const body = await response.json();
      if (!response.ok) {
        if (mode === "setup" && body.error === "alreadyInstalled") {
          router.replace("/login"); router.refresh(); return;
        }
        const message = t[body.error as keyof Dictionary];
        setError(typeof message === "string" ? message : t.validation);
        (form.elements.namedItem("password") as HTMLInputElement).value = "";
        if (mode === "setup") (form.elements.namedItem("confirmPassword") as HTMLInputElement).value = "";
        if (mode === "login") {
          (form.elements.namedItem("verifyCode") as HTMLInputElement).value = "";
          void refreshCaptcha();
        }
        return;
      }
      router.replace(mode === "setup" ? "/login" : "/");
      router.refresh();
    } catch {
      setError(t.unavailable);
      (form.elements.namedItem("password") as HTMLInputElement).value = "";
      if (mode === "setup") (form.elements.namedItem("confirmPassword") as HTMLInputElement).value = "";
    }
    finally { setPending(false); }
  }
  return <form onSubmit={submit} className="space-y-5">
    {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    {mode === "setup" && <div className="space-y-2"><Label htmlFor="siteName">{t.siteName}</Label><Input id="siteName" name="siteName" defaultValue="Mosaic Base" maxLength={100} required autoComplete="organization" /></div>}
    <div className="space-y-2"><Label htmlFor="account">{t.account}</Label><Input id="account" name="account" required minLength={mode === "setup" ? 5 : undefined} maxLength={mode === "setup" ? 20 : 100} autoComplete="username" /></div>
    <div className="space-y-2"><Label htmlFor="password">{t.password}</Label><Input id="password" name="password" type="password" required minLength={mode === "setup" ? 6 : undefined} autoComplete={mode === "setup" ? "new-password" : "current-password"} /></div>
    {mode === "setup" && <div className="space-y-2"><Label htmlFor="confirmPassword">{text("admin.setup.confirmpassword")}</Label><Input id="confirmPassword" name="confirmPassword" type="password" required minLength={6} autoComplete="new-password" /></div>}
    {mode === "setup" && <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="fullName">{t.fullName}</Label><Input id="fullName" name="fullName" maxLength={30} autoComplete="name" /></div>
      <div className="space-y-2"><Label htmlFor="email">{t.email}</Label><Input id="email" name="email" type="email" maxLength={255} autoComplete="email" /></div>
    </div>}
    {mode === "login" && <div className="space-y-2"><Label htmlFor="verifyCode">{t.verifyCode}</Label><div className="flex items-center gap-2">
      <Input id="verifyCode" name="verifyCode" maxLength={4} minLength={4} required autoComplete="off" className="min-w-0 flex-1" />
      <div className="flex h-10 w-24 shrink-0 items-center justify-center rounded border bg-white">{captcha ? <img src={captcha.img} width={96} height={40} alt={t.verifyCode} /> : <span className="px-1 text-xs text-neutral-500">{t.loadingCaptcha}</span>}</div>
      <Button type="button" variant="outline" size="icon" aria-label={t.refreshCaptcha} disabled={captchaPending} onClick={() => { setError(""); void refreshCaptcha(); }}><RefreshCw className="size-4" /></Button>
    </div></div>}
    <Button type="submit" className="w-full" disabled={pending || (mode === "login" && (!captcha || captchaPending))}>{pending ? t.submitting : mode === "setup" ? t.submitSetup : t.login}</Button>
  </form>;
}
