"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useInterfaceText } from "./providers";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Alert, AlertDescription } from "./ui/alert";

export function RecoveryForm() {
  const text = useInterfaceText(), router = useRouter();
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  const password = useRef<HTMLInputElement>(null);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const form = event.currentTarget, data = new FormData(form);
    const value = String(data.get("newPassword") || "");
    if (value !== data.get("confirmation")) { setError(text("admin.setup.passwordmismatch")); password.current?.focus(); return; }
    if (new TextEncoder().encode(value).length > 72) { setError(text("admin.recovery.passwordpolicy")); password.current?.focus(); return; }
    setPending(true);
    try {
      const response = await fetch("/api/session/recovery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ newPassword: value }) });
      const result = await response.json();
      if (response.status === 401) { window.location.replace("/login?recovery=expired"); return; }
      if (!response.ok) { setError(text("admin.recovery.failed")); return; }
      // A fresh document also clears the restricted form and any prior development observer.
      window.location.replace(result.requiresLogin ? "/login?password=changed" : "/");
    } catch { setError(text("admin.recovery.unavailable")); }
    finally { form.reset(); setPending(false); }
  }
  async function logout() {
    setPending(true);
    try {
      const response = await fetch("/api/session", { method: "DELETE" });
      const result = await response.json();
      if (result.localSignedOut) { window.location.replace("/login?logout=unconfirmed"); return; }
      if (!response.ok) throw Error();
      router.replace("/login"); router.refresh();
    } catch { setError(text("admin.recovery.unavailable")); setPending(false); }
  }
  return <form onSubmit={submit} className="space-y-5">
    {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    <div className="space-y-2"><Label htmlFor="recovery-password">{text("admin.account.newpassword")}</Label><Input ref={password} id="recovery-password" name="newPassword" type="password" autoComplete="new-password" minLength={8} maxLength={72} required aria-describedby="recovery-policy" /></div>
    <p id="recovery-policy" className="text-sm text-muted-foreground">{text("admin.recovery.passwordpolicy")}</p>
    <div className="space-y-2"><Label htmlFor="recovery-confirmation">{text("admin.setup.confirmpassword")}</Label><Input id="recovery-confirmation" name="confirmation" type="password" autoComplete="new-password" minLength={8} maxLength={72} required /></div>
    <Button type="submit" className="w-full" disabled={pending}>{text(pending ? "admin.account.saving" : "admin.recovery.submit")}</Button>
    <Button type="button" variant="outline" className="w-full" disabled={pending} onClick={logout}>{text("admin.recovery.signout")}</Button>
  </form>;
}
