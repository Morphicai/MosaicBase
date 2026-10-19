"use client";
import { useEffect, useState } from "react";
import { useInterfaceLocale, useInterfaceText } from "./providers";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Alert, AlertDescription } from "./ui/alert";
import { AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "./ui/alert-dialog";

export function SessionControls() {
  const text = useInterfaceText(), locale = useInterfaceLocale();
  const [deadline, setDeadline] = useState<number | null>(null), [error, setError] = useState("");
  const [pending, setPending] = useState(false), [renewed, setRenewed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/session", { signal: controller.signal }).then(async response => {
      if (response.status === 401) { window.location.replace("/login"); return; }
      if (!response.ok) throw Error();
      const value = await response.json();
      if (!Number.isSafeInteger(value.expiresAt)) throw Error();
      setDeadline(value.expiresAt);
    }).catch(() => { if (!controller.signal.aborted) setError(text("admin.session.statusfailed")); });
    return () => controller.abort();
  }, [text]);
  async function renew() {
    setPending(true); setError(""); setRenewed(false);
    try {
      const response = await fetch("/api/session/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (response.status === 401) { window.location.replace("/login"); return; }
      if (!response.ok) throw Error();
      setRenewed(true);
    } catch { setError(text("admin.session.statusfailed")); } finally { setPending(false); }
  }
  async function logoutAll() {
    setPending(true); setError("");
    try {
      const response = await fetch("/api/session/logout-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const value = await response.json();
      if (value.localSignedOut) { window.location.replace("/login?logout=unconfirmed"); return; }
      if (!response.ok) throw Error();
      window.location.replace("/login");
    } catch { setError(text("admin.session.unconfirmed")); setPending(false); }
  }
  return <Card><CardHeader><CardTitle>{text("admin.session.title")}</CardTitle><CardDescription>{text("admin.session.description")}</CardDescription></CardHeader><CardContent className="space-y-4">
    {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    {deadline && <p className="text-sm text-muted-foreground">{text("admin.session.deadline", { time: new Date(deadline).toLocaleString(locale) })}</p>}
    {renewed && <p role="status" className="text-sm">{text("admin.session.renewed")}</p>}
    <div className="flex flex-wrap gap-3"><Button variant="outline" disabled={pending} onClick={renew}>{text("admin.session.renew")}</Button>
      <AlertDialog><AlertDialogTrigger asChild><Button variant="outline" disabled={pending}>{text("admin.session.logoutall")}</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{text("admin.session.logoutall")}</AlertDialogTitle><AlertDialogDescription>{text("admin.session.confirmall")}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{text("admin.ui.cancel")}</AlertDialogCancel><AlertDialogAction onClick={logoutAll}>{text("admin.session.confirm")}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </div>
  </CardContent></Card>;
}
