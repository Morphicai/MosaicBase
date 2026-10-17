"use client";

import { useEffect, useRef, useState } from "react";
import type { AltchaWidgetElement } from "altcha";
import type { Dictionary } from "@/lib/dictionary";
import { Button } from "@/components/ui/button";

export function LoginChallenge({ account, t, locale, onProof, onCooldown }: {
  account: string; t: Dictionary; locale: "zh-CN" | "en-US"; onProof: (proof: string) => void; onCooldown: (seconds: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let element: AltchaWidgetElement | undefined;
    setUnavailable(false);
    async function mount() {
      try {
        await import("altcha");
        await import("altcha/i18n/zh-cn");
        if (cancelled || !container.current) return;
        element = document.createElement("altcha-widget");
        const update = (event: Event) => {
          const detail = (event as CustomEvent<{ state: string; payload?: string }>).detail;
          onProof(detail.state === "verified" ? detail.payload || "" : "");
        };
        element.addEventListener("statechange", update);
        element.style.cssText = "display:block;--altcha-max-width:100%;--altcha-color-base:var(--card);--altcha-color-base-content:var(--foreground);--altcha-color-neutral:var(--border);--altcha-border-color:var(--border);--altcha-color-primary:var(--primary);--altcha-color-primary-content:var(--primary-foreground);--altcha-border-radius:var(--radius);--altcha-checkbox-border-color:var(--ring);--altcha-color-error:var(--destructive);font-size:14px";
        container.current.append(element);
        // ALTCHA's Svelte custom element exposes its methods after connection's microtask.
        await Promise.resolve();
        if (cancelled) return;
        await element.configure({
          challenge: "/api/login/challenge", language: locale === "en-US" ? "en" : "zh-cn",
          name: "altcha", auto: "off", workers: 2, humanInteractionSignature: false,
          fetch: async () => {
            const response = await fetch("/api/login/challenge", {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account }),
            });
            if (!response.ok) {
              const body = await response.clone().json().catch(() => ({}));
              if (!cancelled) onCooldown(body.protection?.retryAfterSeconds || 0);
              throw new Error("Challenge unavailable");
            }
            return response;
          },
        });
        if (!cancelled) void element.verify();
      } catch { if (!cancelled) setUnavailable(true); }
    }
    void mount();
    return () => { cancelled = true; element?.remove(); };
  }, [account, attempt, onProof, onCooldown, locale]);
  return <div className="space-y-2">
    <p className="text-sm text-muted-foreground">{t.loginChallengeHint}</p>
    <div ref={container} />
    {unavailable && <p role="alert" className="text-sm text-destructive">{t.unavailable}</p>}
    <Button type="button" variant="ghost" size="sm" onClick={() => { onProof(""); setAttempt(v => v + 1); }}>{t.retryVerification}</Button>
  </div>;
}
