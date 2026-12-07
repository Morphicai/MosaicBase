"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import type { Dictionary } from "@/lib/dictionary";
import type { AdminSsoMethod } from "@/lib/core";

/**
 * 登录页的管理域 SSO 入口。点击后经 BFF 发起 begin,拿到跳转地址后整页跳转
 * 到身份源(redirect 模式);事务细节留在服务端,浏览器只看到 authorizationUrl。
 */
export function AdminSsoButtons({ methods, t, returnTo }: { methods: AdminSsoMethod[]; t: Dictionary; returnTo?: string }) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function begin(method: AdminSsoMethod) {
    setPending(method.connectionKey);
    setError("");
    try {
      const response = await fetch("/api/auth/admin/sso/begin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ realmKey: method.realmKey, connectionKey: method.connectionKey, ...(returnTo ? { returnTo } : {}) }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.authorizationUrl !== "string") {
        // 限流时透出重试等待(review 修复):protection.retryAfterSeconds 由 BFF 自 200006 负载透传。
        const retryAfterSeconds = body.protection?.retryAfterSeconds;
        throw new Error(body.error === "loginRateLimited"
          ? `${t.loginRateLimited}${Number.isInteger(retryAfterSeconds) ? ` (${retryAfterSeconds}s)` : ""}`
          : t.ssoFailed);
      }
      window.location.href = body.authorizationUrl;
    } catch (beginError) {
      setError(beginError instanceof Error ? beginError.message : t.ssoFailed);
      setPending(null);
    }
  }

  if (!methods.length) return null;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator">
        <span className="h-px flex-1 bg-border" />
        {t.ssoOr}
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="grid gap-2">
        {methods.map((method) => (
          <Button key={method.realmKey + ":" + method.connectionKey} type="button" variant="outline" disabled={pending !== null} onClick={() => void begin(method)}>
            {pending === method.connectionKey ? <Loader2 className="size-4 animate-spin" /> : <span aria-hidden className="inline-flex size-4 items-center justify-center rounded-full border text-[10px] font-medium">{method.name.slice(0, 1).toUpperCase()}</span>}
            {t.ssoContinueWith.replace("{name}", method.name)}
          </Button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
