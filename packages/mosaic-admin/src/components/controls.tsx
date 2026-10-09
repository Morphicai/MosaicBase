"use client";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { Moon, Sun } from "lucide-react";

import type { Dictionary } from "@/lib/dictionary";
export function Controls({ t, locale }: { t: Dictionary; locale: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function changeLanguage(nextLocale: string) {
    setPending(true); setError("");
    try {
      const response = await fetch("/api/preferences", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale: nextLocale }) });
      if (!response.ok) throw Error();
      router.refresh();
    } catch { setError(t.unavailable); } finally { setPending(false); }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <select aria-label={t.language} value={locale} disabled={pending} onChange={event => changeLanguage(event.target.value)} className="h-9 max-w-36 rounded-md border bg-background px-2 text-sm">
      <option value="zh-CN">简体中文</option><option value="en-US">English</option>
    </select>
    <Button variant="outline" size="icon" aria-label={t.theme} onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
      <Sun className="size-4 dark:hidden" /><Moon className="hidden size-4 dark:block" />
    </Button>
    {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
  </div>;
}
