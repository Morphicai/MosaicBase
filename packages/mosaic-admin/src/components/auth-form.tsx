"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LoginChallenge } from "./login-challenge";

import type { Dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";

export function AuthForm({ mode, t, locale, returnTo }: { mode: "setup" | "login"; t: Dictionary; locale: "zh-CN" | "en-US"; returnTo?: string }) {
  const text = interfaceText(t);
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [account, setAccount] = useState("");
  const [challengeRequired, setChallengeRequired] = useState(false);
  const [proof, setProof] = useState("");
  const [challengeAttempt, setChallengeAttempt] = useState(0);
  const [retryAfter, setRetryAfter] = useState(0);
  const onProof = useCallback((value: string) => setProof(value), []);
  const onCooldown = useCallback((seconds: number) => setRetryAfter(seconds), []);
  useEffect(() => {
    if (!retryAfter) return;
    const timer = setTimeout(() => setRetryAfter(v => Math.max(0, v - 1)), 1000);
    return () => clearTimeout(timer);
  }, [retryAfter]);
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
    if (mode === "login" && proof) values.altcha = proof;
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
          setProof("");
          setChallengeRequired(body.protection?.challengeRequired === true);
          setRetryAfter(body.protection?.retryAfterSeconds || 0);
          setChallengeAttempt(v => v + 1);
        }
        return;
      }
      router.replace(mode === "setup" ? "/login" : body.state === "recovery" ? "/recover" : returnTo || "/");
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
    <div className="space-y-2"><Label htmlFor="account">{t.account}</Label><Input id="account" name="account" required minLength={mode === "setup" ? 5 : undefined} maxLength={mode === "setup" ? 20 : 255} autoComplete="username" value={account} onChange={event => { setAccount(event.target.value); setProof(""); setChallengeRequired(false); }} /></div>
    <div className="space-y-2"><Label htmlFor="password">{t.password}</Label><Input id="password" name="password" type="password" required minLength={mode === "setup" ? 6 : undefined} autoComplete={mode === "setup" ? "new-password" : "current-password"} /></div>
    {mode === "setup" && <div className="space-y-2"><Label htmlFor="confirmPassword">{text("admin.setup.confirmpassword")}</Label><Input id="confirmPassword" name="confirmPassword" type="password" required minLength={6} autoComplete="new-password" /></div>}
    {mode === "setup" && <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="fullName">{t.fullName}</Label><Input id="fullName" name="fullName" maxLength={30} autoComplete="name" /></div>
      <div className="space-y-2"><Label htmlFor="email">{t.email}</Label><Input id="email" name="email" type="email" maxLength={255} autoComplete="email" /></div>
    </div>}
    {mode === "login" && challengeRequired && !retryAfter && <LoginChallenge key={challengeAttempt} account={account} t={t} locale={locale} onProof={onProof} onCooldown={onCooldown} />}
    {retryAfter > 0 && <p role="status" className="text-sm text-muted-foreground">{t.loginRetryAfter.replace("{seconds}", String(retryAfter))}</p>}
    <Button type="submit" className="w-full" disabled={pending || retryAfter > 0 || (mode === "login" && challengeRequired && !proof)}>{pending ? t.submitting : mode === "setup" ? t.submitSetup : t.login}</Button>
  </form>;
}
