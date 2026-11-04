"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { Dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
import type { InvitationShape } from "@/app/(entry)/invite/[token]/page";

type Step = "verify" | "activate" | "done";

/**
 * 邀请接受闭环:① 受邀邮箱验证码 → ② SSO 首登钉死(整页跳 IdP)或本地密码激活。
 * 所有调用经 BFF(/api/invitations/* 公开转发),token 不出现在日志与分析事件里。
 */
export function InvitationAcceptForm({ token, shape, t, locale }: { token: string; shape: InvitationShape; t: Dictionary; locale: "zh-CN" | "en-US" }) {
  const text = interfaceText(t);
  const router = useRouter();
  const [step, setStep] = useState<Step>(shape.emailVerified ? "activate" : "verify");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function call(action: string, body: Record<string, unknown>): Promise<boolean> {
    setPending(true); setError("");
    try {
      const response = await fetch(`/api/invitations/${token}${action ? `/${action}` : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(typeof payload.message === "string" ? payload.message : text("admin.invite.failed"));
        return false;
      }
      return true;
    } catch {
      setError(text("admin.invite.failed"));
      return false;
    } finally {
      setPending(false);
    }
  }

  async function sendCode() {
    if (await call("begin-verify", {})) setCodeSent(true);
  }

  async function verifyCode() {
    if (!/^\d{8}$/.test(code)) { setError(text("admin.invite.code")); return; }
    if (await call("confirm-verify", { code })) setStep("activate");
  }

  async function beginSso() {
    if (!shape.begin) return;
    setPending(true); setError("");
    try {
      const response = await fetch("/api/auth/admin/sso/begin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ realmKey: shape.begin.realmKey, connectionKey: shape.begin.connectionKey }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.authorizationUrl !== "string") throw new Error(text("admin.invite.failed"));
      window.location.href = body.authorizationUrl;
    } catch (beginError) {
      setError(beginError instanceof Error ? beginError.message : text("admin.invite.failed"));
      setPending(false);
    }
  }

  async function activateLocal() {
    if (password.length < 6) { setError(text("admin.invite.failed")); return; }
    if (password !== confirm) { setError(text("admin.invite.passwordmismatch")); return; }
    if (await call("activate-local", { password })) {
      setStep("done");
      setTimeout(() => { router.replace("/login"); router.refresh(); }, 1200);
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{text("admin.invite.expired", { time: new Date(shape.expiresAt).toLocaleString(locale) })}</p>
      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}

      {step === "verify" && (
        <div className="space-y-4">
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={sendCode} disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" />}
              {text(codeSent ? "admin.invite.resendcode" : "admin.invite.sendcode")}
            </Button>
          </div>
          {codeSent && (
            <div className="space-y-2">
              <Label htmlFor="invitation-code">{text("admin.invite.code")}</Label>
              <div className="flex gap-2">
                <Input
                  id="invitation-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                />
                <Button type="button" onClick={verifyCode} disabled={pending || code.length !== 8}>
                  {pending && <Loader2 className="size-4 animate-spin" />}
                  {text("admin.invite.verify")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {step === "activate" && shape.activationPath === "sso" && shape.begin && (
        <div className="space-y-4">
          <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{text("admin.invite.verified")}</p>
          <Button type="button" className="w-full" onClick={beginSso} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            {text("admin.invite.ssoaction", { name: shape.connectionDisplayName ?? shape.begin.connectionKey })}
          </Button>
        </div>
      )}

      {step === "activate" && shape.activationPath === "local" && (
        <div className="space-y-4">
          <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{text("admin.invite.verified")}</p>
          <p className="text-sm font-medium">{text("admin.invite.localtitle")}</p>
          <div className="space-y-2">
            <Label htmlFor="invitation-password">{t.password}</Label>
            <Input id="invitation-password" type="password" autoComplete="new-password" minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="invitation-confirm">{text("admin.setup.confirmpassword")}</Label>
            <Input id="invitation-confirm" type="password" autoComplete="new-password" minLength={6} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
          </div>
          <Button type="button" className="w-full" onClick={activateLocal} disabled={pending || password.length < 6}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            {text("admin.invite.activate")}
          </Button>
        </div>
      )}

      {step === "done" && (
        <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{text("admin.invite.done")}</p>
      )}
    </div>
  );
}
