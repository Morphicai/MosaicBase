"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import type { Dictionary } from "@/lib/dictionary";

/** 首次登录绑定的确认动作:令牌一次性、10 分钟有效,由 Core 校验并写审计。 */
export function AdminSsoLinkConfirm({ token, t }: { token: string; t: Dictionary }) {
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setPending(true); setError("");
    try {
      const response = await fetch("/api/sso/link/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link: token }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.linked !== true) throw new Error(response.status === 401 ? t.ssoLinkSignin : t.ssoLinkFailed);
      setDone(true);
    } catch (confirmError) { setError(confirmError instanceof Error ? confirmError.message : t.ssoLinkFailed); }
    finally { setPending(false); }
  }

  if (done) return <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{t.ssoLinkDone}</p>;
  return (
    <div className="space-y-3">
      <Button type="button" onClick={confirm} disabled={pending || !token}>
        {pending && <Loader2 className="size-4 animate-spin" />}
        {t.ssoLinkConfirm}
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
