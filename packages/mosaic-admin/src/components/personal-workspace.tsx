"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useInterfaceText } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { AdminSelf } from "@/lib/contracts";
import { SessionControls } from "./session-controls";

export function PersonalWorkspace({ user }: { user: AdminSelf }) {
  const text = useInterfaceText(), router = useRouter();
  const [profile, setProfile] = useState({ fullName: user.fullName, email: user.email, phoneNum: user.phoneNum });
  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "", confirmation: "" });
  const [saving, setSaving] = useState(false), [changing, setChanging] = useState(false);
  const [profileError, setProfileError] = useState(""), [passwordError, setPasswordError] = useState("");
  const [saved, setSaved] = useState(false);
  async function saveProfile(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setProfileError(""); setSaved(false);
    try {
      const response = await fetch("/api/me", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });
      if (response.status === 401) { router.replace("/login"); router.refresh(); return; }
      if (!response.ok) throw Error();
      setSaved(true); router.refresh();
    } catch { setProfileError(text("admin.account.saveerror")); } finally { setSaving(false); }
  }
  async function changePassword(event: React.FormEvent) {
    event.preventDefault(); setPasswordError("");
    if (passwords.newPassword !== passwords.confirmation) { setPasswordError(text("admin.setup.passwordmismatch")); return; }
    if (new TextEncoder().encode(passwords.newPassword).length > 72) { setPasswordError(text("admin.recovery.passwordpolicy")); return; }
    setChanging(true);
    try {
      const response = await fetch("/api/me/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword: passwords.currentPassword, newPassword: passwords.newPassword }) });
      const result = await response.json();
      if (response.status === 401) { router.replace("/login"); router.refresh(); return; }
      if (!response.ok) { setPasswordError(text(result.error === "wrongPassword" ? "admin.account.wrongpassword" : "admin.account.passworderror")); return; }
      router.replace("/login"); router.refresh();
    } catch { setPasswordError(text("admin.account.passworderror")); }
    finally { setPasswords({ currentPassword: "", newPassword: "", confirmation: "" }); setChanging(false); }
  }
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-semibold tracking-tight">{text("admin.account.title")}</h1><p className="mt-2 text-sm text-muted-foreground">{text("admin.account.description")}</p></div>
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card><CardHeader><CardTitle>{text("admin.account.profile")}</CardTitle><CardDescription>{text("admin.account.profilehint")}</CardDescription></CardHeader><CardContent>
        <form onSubmit={saveProfile} className="space-y-4">
          {profileError && <Alert variant="destructive"><AlertDescription>{profileError}</AlertDescription></Alert>}
          {saved && <p role="status" className="text-sm">{text("admin.account.saved")}</p>}
          <div className="space-y-2"><Label htmlFor="own-account">{text("admin.account.identifier")}</Label><Input id="own-account" value={user.account} readOnly /></div>
          <div className="space-y-2"><Label htmlFor="own-name">{text("admin.account.name")}</Label><Input id="own-name" name="fullName" value={profile.fullName} maxLength={30} autoComplete="name" onChange={e => setProfile({ ...profile, fullName: e.target.value })} /></div>
          <div className="space-y-2"><Label htmlFor="own-email">{text("admin.account.email")}</Label><Input id="own-email" name="email" type="email" value={profile.email} maxLength={255} autoComplete="email" onChange={e => setProfile({ ...profile, email: e.target.value })} /></div>
          <div className="space-y-2"><Label htmlFor="own-phone">{text("admin.account.phone")}</Label><Input id="own-phone" name="phoneNum" type="tel" value={profile.phoneNum} maxLength={20} autoComplete="tel" onChange={e => setProfile({ ...profile, phoneNum: e.target.value })} /></div>
          <Button type="submit" disabled={saving}>{text(saving ? "admin.account.saving" : "admin.account.save")}</Button>
        </form>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>{text("admin.account.password")}</CardTitle><CardDescription>{text("admin.account.passwordhint")}</CardDescription></CardHeader><CardContent>
        <form onSubmit={changePassword} className="space-y-4">
          {passwordError && <Alert variant="destructive"><AlertDescription>{passwordError}</AlertDescription></Alert>}
          <div className="space-y-2"><Label htmlFor="current-password">{text("admin.account.currentpassword")}</Label><Input id="current-password" type="password" required autoComplete="current-password" value={passwords.currentPassword} onChange={e => setPasswords({ ...passwords, currentPassword: e.target.value })} /></div>
          <div className="space-y-2"><Label htmlFor="new-password">{text("admin.account.newpassword")}</Label><Input id="new-password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" value={passwords.newPassword} onChange={e => setPasswords({ ...passwords, newPassword: e.target.value })} /></div>
          <div className="space-y-2"><Label htmlFor="confirm-password">{text("admin.setup.confirmpassword")}</Label><Input id="confirm-password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" value={passwords.confirmation} onChange={e => setPasswords({ ...passwords, confirmation: e.target.value })} /></div>
          <Button type="submit" disabled={changing}>{text(changing ? "admin.account.saving" : "admin.account.changepassword")}</Button>
        </form>
      </CardContent></Card>
    </div>
    <SessionControls />
    <Card id="help" className="scroll-mt-24"><CardHeader><CardTitle>{text("admin.account.help")}</CardTitle><CardDescription>{text("admin.account.helphint")}</CardDescription></CardHeader><CardContent className="space-y-5 text-sm leading-6">
      <section><h2 className="font-medium">{text("admin.account.sessiontitle")}</h2><p className="mt-1 text-muted-foreground">{text("admin.account.sessionhelp")}</p></section>
      <section><h2 className="font-medium">{text("admin.account.permissiontitle")}</h2><p className="mt-1 text-muted-foreground">{text("admin.account.permissionhelp")}</p></section>
      <section><h2 className="font-medium">{text("admin.account.recoverytitle")}</h2><p className="mt-1 text-muted-foreground">{text("admin.account.recoveryhelp")}</p></section>
    </CardContent></Card>
  </div>;
}
