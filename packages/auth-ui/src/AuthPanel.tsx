"use client";

import { useEffect, useId, useState } from "react";
import type { CSSProperties, FormEvent, ChangeEvent, ReactNode } from "react";
import type { AuthChallengeSchema, AuthError, AuthFormField, AuthFormSchema, AuthMethod, AuthUser, IdentifierKind } from "@optimus/auth-sdk";
import { useAuth } from "./AuthProvider";

export interface AuthPanelProps {
  className?: string;
  title?: string;
  initialMode?: "login" | "register";
  onSuccess?: (user: AuthUser) => void;
  onRedirect?: (url: string) => void;
  fieldRenderers?: Record<string, (field: AuthFormField, value: unknown, onChange: (value: unknown) => void) => ReactNode>;
  renderField?: (field: AuthFormField, value: unknown, onChange: (value: unknown) => void) => ReactNode | null;
}

const shell: CSSProperties = { boxSizing: "border-box", width: "min(100%, 420px)", margin: "0 auto", padding: 32, border: "1px solid #e5e7eb", borderRadius: 16, background: "#fff", color: "#172033", boxShadow: "0 16px 45px rgba(22, 32, 54, .08)" };
const field: CSSProperties = { boxSizing: "border-box", width: "100%", minHeight: 44, border: "1px solid #cbd5e1", borderRadius: 8, padding: "10px 12px", color: "#172033", background: "#fff", fontSize: 15 };
const primary: CSSProperties = { ...field, border: "none", background: "#2155a5", color: "#fff", fontWeight: 650, cursor: "pointer", marginTop: 8 };
const secondary: CSSProperties = { ...field, border: "1px solid #747775", color: "#1f1f1f", background: "#fff", fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 10, fontFamily: "Google Sans, Arial, sans-serif" };
const label: CSSProperties = { display: "block", marginBottom: 6, fontSize: 13, fontWeight: 600 };
const iconStyle: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, borderRadius: 6, background: "#eef2f7", color: "#24324a", fontSize: 12, fontWeight: 700 };
const iconGlyph = (icon?: string): string => ({ google: "G", microsoft: "⊞", apple: "", github: "◖", facebook: "f", discord: "◌", kakao: "K", linkedin: "in", twitter: "𝕏", wechat: "微", "username-password": "••" }[icon || ""] || "•");

export function AuthPanel({ className, title = "Sign in", initialMode = "login", onSuccess, onRedirect, fieldRenderers = {}, renderField }: AuthPanelProps) {
  const { client, state, config, configError, loadingConfig, reloadConfig } = useAuth();
  const formId = useId();
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [kind, setKind] = useState<IdentifierKind | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState(false);
  const [passwordConnectionKey, setPasswordConnectionKey] = useState<string | null>(null);
  const [formMethod, setFormMethod] = useState<AuthMethod | null>(null);
  const [formSchema, setFormSchema] = useState<AuthFormSchema | null>(null);
  const [formChallenge, setFormChallenge] = useState<AuthChallengeSchema | null>(null);
  const [formTransactionId, setFormTransactionId] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});

  useEffect(() => {
    if (!client || typeof window === "undefined" || new URLSearchParams(window.location.search).get("auth_link") !== "required") return;
    let active = true;
    void client.getPendingLink().then((result) => { if (active) setPendingLink(!result.error && result.data.required); });
    return () => { active = false; };
  }, [client]);

  const methods = [...(config?.methods || [])].sort((a, b) => a.displayOrder - b.displayOrder || a.connectionKey.localeCompare(b.connectionKey));
  const redirectMethods = methods.filter((method) => method.interaction === "redirect");
  const passwordMethods = methods.filter((method) => method.kind === "password" && method.interaction === "credential-request");
  const passwordMethod = passwordConnectionKey === null
    ? passwordMethods[0]
    : passwordMethods.find((method) => method.connectionKey === passwordConnectionKey);
  const passwordSelectionMissing = passwordConnectionKey !== null && !passwordMethod;
  const policy = passwordMethod?.credentialRequest;
  const identifierKinds = policy?.identifierKinds || [];
  const selectedKind = kind && identifierKinds.includes(kind) ? kind : identifierKinds[0];
  const effectiveMode = mode === "register" && policy?.registrationEnabled ? "register" : "login";

  const refreshIfUnavailable = async (authError: AuthError) => {
    if (authError.code === "method_unavailable" || authError.status === 404) await reloadConfig();
  };

  const startRedirect = async (connectionKey: string) => {
    if (!client) return;
    setBusy(true); setError(null);
    const result = await client.begin({ connectionKey });
    if (result.error) {
      setError(result.error.message);
      await refreshIfUnavailable(result.error);
      setBusy(false);
      return;
    }
    if (result.data.interaction !== "redirect" || !result.data.authorizationUrl) {
      setError("This authentication method requires a different interaction.");
      setBusy(false);
      return;
    }
    if (onRedirect) onRedirect(result.data.authorizationUrl);
    else window.location.assign(result.data.authorizationUrl);
  };

  const startForm = async (method: AuthMethod) => {
    if (!client) return;
    setBusy(true); setError(null);
    const result = await client.begin({ connectionKey: method.connectionKey, operation: mode === "register" ? "signUp" : "signIn" });
    if (result.error) { setError(result.error.message); setBusy(false); return; }
    setFormMethod(method); setFormSchema(result.data.form || method.form || null); setFormChallenge(result.data.challenge || method.challenge || null);
    setFormTransactionId(result.data.transactionId); setFormValues({}); setBusy(false);
    if (!result.data.form && !result.data.challenge) setError("This authentication method did not return a form.");
  };

  const submitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !formTransactionId) return;
    setBusy(true); setError(null);
    const result = await client.complete({ transactionId: formTransactionId, values: formValues });
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    if (result.data.verificationRequired) { setFormMethod(null); setFormSchema(null); setFormTransactionId(null); setError(result.data.message || "Please complete the verification step sent by the provider."); return; }
    if (!result.data.user) { setError("Platform session was not established"); return; }
    setFormMethod(null); setFormSchema(null); setFormChallenge(null); setFormTransactionId(null); setFormValues({});
    onSuccess?.(result.data.user);
  };

  const renderSchemaField = (field: AuthFormField) => {
    const value = formValues[field.id];
    const onChange = (next: unknown) => setFormValues(previous => ({ ...previous, [field.id]: next }));
    const custom = renderField?.(field, value, onChange) ?? fieldRenderers[field.renderer || field.type]?.(field, value, onChange);
    if (custom !== undefined && custom !== null) return custom;
    const common = { value: value === undefined ? '' : value as any, required: field.required, placeholder: field.placeholder, onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange(event.target.value) };
    if (field.type === "select") return <select {...common as any}>{(field.options || []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
    if (field.type === "checkbox") return <input type="checkbox" checked={Boolean(value)} onChange={event => onChange(event.target.checked)} />;
    if (field.type === "qrcode") return <div data-auth-challenge="qrcode" data-payload={formChallenge?.payload || ''}>{formChallenge?.payload || '二维码准备中'}</div>;
    return <input {...common as any} type={field.type === "password" ? "password" : field.type === "number" ? "number" : "text"} inputMode={field.inputMode as any} />;
  };

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !passwordMethod || !policy || !selectedKind) return;
    setBusy(true); setError(null);
    const result = effectiveMode === "login"
      ? await client.signInWithPassword({ connectionKey: passwordMethod.connectionKey, identifier: { kind: selectedKind, value: identifier }, password })
      : await client.register({ connectionKey: passwordMethod.connectionKey, [selectedKind]: identifier, password });
    if (result.error) {
      if (result.error.code === "link_required") setPendingLink(true);
      setError(result.error.code === "link_required" ? "Sign in to your existing account again to link this method." : result.error.message);
      await refreshIfUnavailable(result.error);
      setBusy(false);
      return;
    }
    setBusy(false);
    setPassword("");
    onSuccess?.(result.data.user);
  };

  const completeLink = async () => {
    if (!client) return;
    setBusy(true); setError(null);
    const result = await client.completePendingLink();
    setBusy(false);
    if (result.error) {
      setError(result.error.status === 403 ? "Sign out, then sign in to your existing account again before linking." : result.error.message);
      return;
    }
    setPendingLink(false);
    onSuccess?.(result.data.user);
  };

  return <section className={className} style={shell} aria-label="Authentication">
    <h2 style={{ margin: "0 0 6px", fontSize: 26, lineHeight: 1.2 }}>{title}</h2>
    <p style={{ margin: "0 0 24px", color: "#516074", fontSize: 14 }}>Use an available method for this project.</p>
    {pendingLink && <p role="status" style={{ color: "#2155a5", fontSize: 14 }}>This sign-in method needs confirmation from your existing account. Sign in to that account again, then complete linking.</p>}
    {error && <p role="alert" style={{ color: "#a73434", fontSize: 13 }}>{error}</p>}

    {state.status === "authenticated" && <div aria-live="polite">
      <p>Signed in as {state.user?.nickname || state.user?.username || state.user?.email || "your account"}.</p>
      {pendingLink && <button type="button" style={primary} disabled={busy || !client} onClick={() => { void completeLink(); }}>{busy ? "Please wait…" : "Complete account linking"}</button>}
      <button type="button" style={secondary} onClick={() => { void client?.signOut(); }}>Sign out</button>
    </div>}

    {state.status !== "authenticated" && <>
      {state.status === "unavailable" && <p role="alert" style={{ color: "#a73434" }}>Session status is temporarily unavailable. Try again.</p>}
      {loadingConfig && !config && <p role="status">Loading sign-in methods…</p>}
      {configError && <div role="alert" style={{ color: "#a73434" }}>
        <p>Sign-in methods are temporarily unavailable.</p>
        <button type="button" onClick={() => { void reloadConfig(); }}>Retry</button>
      </div>}
      {!loadingConfig && !configError && methods.length === 0 && <div role="status">
        <p>No sign-in methods are enabled for this project.</p>
        <button type="button" onClick={() => { void reloadConfig(); }}>Check again</button>
      </div>}
      {!configError && redirectMethods.map((method) => <button key={method.connectionKey} type="button" data-testid={`auth-redirect-${method.connectionKey}`} style={{ ...secondary, marginBottom: 14 }} disabled={busy || !client} onClick={() => { void startRedirect(method.connectionKey); }}>
        <span className={`auth-method-icon auth-method-icon-${method.icon || method.slug || "custom"}`} aria-label={method.icon || method.slug || "custom"} style={iconStyle}>{iconGlyph(method.icon || method.slug)}</span>{method.name || "Continue"}
      </button>)}
      {!configError && !formMethod && methods.filter(method => method.interaction === "credential-request" && method.form).map(method => <button key={method.connectionKey} type="button" data-testid={`auth-form-${method.connectionKey}`} style={{ ...secondary, marginBottom: 14 }} disabled={busy || !client} onClick={() => { void startForm(method); }}>
        <span className={`auth-method-icon auth-method-icon-${method.icon || method.slug || "custom"}`} aria-hidden="true" style={iconStyle}>{iconGlyph(method.icon || method.slug)}</span>{method.name}
      </button>)}
      {formMethod && formSchema && <form onSubmit={event => { void submitForm(event); }} aria-label={formMethod.name}>
        {formSchema.fields.map(field => <label key={field.id} style={label}>{field.label}{renderSchemaField(field)}</label>)}
        <button type="submit" style={primary} disabled={busy}>{formSchema.submitLabel || "Continue"}</button>
        {formChallenge?.status && <p role="status">{formChallenge.status}</p>}
        {formSchema.operations?.includes("signUp") && <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(null); }} style={{ border: 0, background: "transparent", color: "#2155a5", cursor: "pointer", marginTop: 16, padding: 0 }}>{mode === "login" ? "Create an account" : "Already have an account? Sign in"}</button>}
      </form>}
      {!configError && !formMethod && passwordMethods.length > 0 && <>
        {redirectMethods.length > 0 && <p style={{ textAlign: "center", color: "#64748b", fontSize: 13, margin: "14px 0" }}>or use a password</p>}
        {(passwordMethods.length > 1 || passwordSelectionMissing) && <div style={{ marginBottom: 12 }}><label htmlFor={`${formId}-connection`} style={label}>Password provider</label><select id={`${formId}-connection`} value={passwordMethod?.connectionKey || ""} onChange={(event) => { setPasswordConnectionKey(event.target.value); setKind(null); setIdentifier(""); setPassword(""); setError(null); }} style={field}>{passwordSelectionMissing && <option value="" disabled>Choose a password method</option>}{passwordMethods.map((method) => <option key={method.connectionKey} value={method.connectionKey}>{method.name || method.connectionKey} · {method.connectionKey}</option>)}</select></div>}
        {passwordSelectionMissing && <p role="status">The selected password method is no longer available. Choose another method to continue.</p>}
        {passwordMethod && policy && selectedKind && <>
        <form onSubmit={(event) => { void submitPassword(event); }}>
          <label htmlFor={`${formId}-identifier`} style={label}>{selectedKind === "email" ? "Email" : selectedKind === "phone" ? "Phone" : "Username"}</label>
          {identifierKinds.length > 1 && <select aria-label="Identifier type" value={selectedKind} onChange={(event) => { setKind(event.target.value as IdentifierKind); setIdentifier(""); }} style={{ ...field, marginBottom: 8 }}>
            {identifierKinds.map((option) => <option key={option} value={option}>{option === "email" ? "Email" : option === "phone" ? "Phone" : "Username"}</option>)}
          </select>}
          <input id={`${formId}-identifier`} type={selectedKind === "email" ? "email" : selectedKind === "phone" ? "tel" : "text"} value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete={selectedKind === "email" ? "email" : "username"} style={field} required />
          <label htmlFor={`${formId}-password`} style={{ ...label, marginTop: 16 }}>Password</label>
          <input id={`${formId}-password`} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={effectiveMode === "register" ? "new-password" : "current-password"} minLength={policy.password.minimumLength} maxLength={policy.password.maximumLength} style={field} required />
          {effectiveMode === "register" && <p style={{ margin: "8px 0", color: "#516074", fontSize: 12 }}>Use {policy.password.minimumLength}–{policy.password.maximumLength} characters.</p>}
          <button type="submit" style={primary} disabled={busy || !client}>{busy ? "Please wait…" : effectiveMode === "register" ? "Create account" : "Sign in with password"}</button>
        </form>
        {policy.registrationEnabled && <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(null); }} style={{ border: 0, background: "transparent", color: "#2155a5", cursor: "pointer", marginTop: 16, padding: 0 }}>
          {effectiveMode === "login" ? "Create an account" : "Already have an account? Sign in"}
        </button>}
        </>}
      </>}
    </>}
  </section>;
}
