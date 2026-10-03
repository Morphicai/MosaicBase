"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, FormEvent, ChangeEvent, ReactNode } from "react";
import type { AuthChallengeSchema, AuthError, AuthFormField, AuthFormSchema, AuthMethod, AuthUser, IdentifierKind } from "@optimus/auth-sdk";
import { QRCodeSVG } from "qrcode.react";
import { CustomLogin } from "./CustomLogin";
import { useAuth } from "./AuthProvider";

export interface AuthFieldRenderContext {
  form: AuthFormSchema;
  challenge?: AuthChallengeSchema;
  operation: "signIn" | "signUp";
  busy: boolean;
}

export interface AuthPanelProps {
  className?: string;
  style?: CSSProperties;
  connectionKey?: string;
  slots?: { header?: ReactNode; beforeForm?: ReactNode; afterForm?: ReactNode; footer?: ReactNode };
  title?: string;
  initialMode?: "login" | "register";
  onSuccess?: (user: AuthUser) => void;
  onRedirect?: (url: string) => void;
  fieldRenderers?: Record<string, (field: AuthFormField, value: unknown, onChange: (value: unknown) => void, context: AuthFieldRenderContext) => ReactNode>;
  renderField?: (field: AuthFormField, value: unknown, onChange: (value: unknown) => void, context: AuthFieldRenderContext) => ReactNode | null;
}

const shell: CSSProperties = { boxSizing: "border-box", width: "min(100%, 420px)", margin: "0 auto", padding: 32, border: "1px solid #e5e7eb", borderRadius: 16, background: "#fff", color: "#172033", boxShadow: "0 16px 45px rgba(22, 32, 54, .08)" };
const field: CSSProperties = { boxSizing: "border-box", width: "100%", minHeight: 44, border: "1px solid #cbd5e1", borderRadius: 8, padding: "10px 12px", color: "#172033", background: "#fff", fontSize: 15 };
const fieldStyle = field;
const primary: CSSProperties = { ...field, border: "none", background: "#2155a5", color: "#fff", fontWeight: 650, cursor: "pointer", marginTop: 8 };
const secondary: CSSProperties = { ...field, border: "1px solid #747775", color: "#1f1f1f", background: "#fff", fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 10, fontFamily: "Google Sans, Arial, sans-serif" };
const label: CSSProperties = { display: "block", marginBottom: 6, fontSize: 13, fontWeight: 600 };
const iconStyle: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, borderRadius: 6, background: "#eef2f7", color: "#24324a", fontSize: 12, fontWeight: 700 };
const iconGlyph = (icon?: string): string => ({ google: "G", microsoft: "⊞", apple: "", github: "◖", facebook: "f", discord: "◌", kakao: "K", linkedin: "in", twitter: "𝕏", wechat: "微", "username-password": "••" }[icon || ""] || "•");

export function AuthPanel({ className, style, connectionKey, slots = {}, title = "Sign in", initialMode = "login", onSuccess, onRedirect, fieldRenderers = {}, renderField }: AuthPanelProps) {
  const { client, loginUi, state, config, configError, loadingConfig, reloadConfig } = useAuth();
  const formId = useId();
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [kind, setKind] = useState<IdentifierKind | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState(false);
  const [passwordConnectionKey, setPasswordConnectionKey] = useState<string | null>(connectionKey || null);
  const [formSchema, setFormSchema] = useState<AuthFormSchema | null>(null);
  const [formChallenge, setFormChallenge] = useState<AuthChallengeSchema | null>(null);
  const [formTransactionId, setFormTransactionId] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [clock, setClock] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const selectionRevision = useRef(0);

  useEffect(() => {
    if (!client || typeof window === "undefined" || new URLSearchParams(window.location.search).get("auth_link") !== "required") return;
    let active = true;
    void client.getPendingLink().then((result) => { if (active) setPendingLink(!result.error && result.data.required); });
    return () => { active = false; };
  }, [client]);

  const methods = [...(config?.methods || [])].sort((a, b) => a.displayOrder - b.displayOrder || a.connectionKey.localeCompare(b.connectionKey));
  const redirectMethods = methods.filter((method) => method.mode === "redirect");
  const passwordMethods = methods.filter((method) => method.mode === "form" || method.mode === "custom-ui");
  const passwordMethod = passwordConnectionKey === null
    ? passwordMethods[0]
    : passwordMethods.find((method) => method.connectionKey === passwordConnectionKey);
  const passwordSelectionMissing = passwordConnectionKey !== null && !passwordMethod;
  const policy = passwordMethod?.credentialRequest;
  const identifierKinds = policy?.identifierKinds || [];
  const selectedKind = kind && identifierKinds.includes(kind) ? kind : identifierKinds[0];
  const activeSchema = formSchema || formChallenge?.form || passwordMethod?.form || null;
  const registrationEnabled = activeSchema ? activeSchema.operations?.includes("signUp") === true : policy?.registrationEnabled === true;
  const effectiveMode = mode === "register" && registrationEnabled ? "register" : "login";
  useEffect(() => {
    const next = activeSchema?.actions?.map(action => Date.parse(action.availableAt || "")).filter(Number.isFinite) || [];
    if (!next.some(value => value > Date.now())) return;
    setClock(Date.now());
    const timer = setInterval(() => { const now = Date.now(); setClock(now); if (!next.some(value => value > now)) clearInterval(timer); }, 500);
    return () => clearInterval(timer);
  }, [activeSchema]);
  const resetSelection = (connectionKey: string) => {
    selectionRevision.current += 1;
    if (client && formTransactionId) void client.cancel(formTransactionId);
    setPasswordConnectionKey(connectionKey); setKind(null); setIdentifier(""); setPassword("");
    setFormSchema(null); setFormChallenge(null); setFormTransactionId(null); setFormValues({});
    setMode("login"); setError(null); setNotice(null);
  };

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
    if (result.data.mode !== "redirect" || !result.data.authorizationUrl) {
      setError("This authentication method requires a different mode.");
      setBusy(false);
      return;
    }
    if (onRedirect) onRedirect(result.data.authorizationUrl);
    else window.location.assign(result.data.authorizationUrl);
  };

  const submitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !passwordMethod || !activeSchema) return;
    if (passwordMethod.challenge !== undefined && !formTransactionId) { await startChallenge(); return; }
    const requestedAction = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-auth-action") || activeSchema.actions?.[0]?.key;
    const revision = selectionRevision.current;
    const submittedValues = { ...formValues };
    let attemptSchema = activeSchema;
    setBusy(true); setError(null); setNotice(null);
    try {
      const started = formTransactionId ? null : await client.begin({ connectionKey: passwordMethod.connectionKey, operation: effectiveMode === "register" ? "signUp" : "signIn" });
      if (started?.error) { setError(started.error.message); await refreshIfUnavailable(started.error); return; }
      if (revision !== selectionRevision.current) return;
      const schema = started?.data?.form || activeSchema;
      attemptSchema = schema;
      setFormSchema(schema); if (started) setFormChallenge(started.data?.challenge || null);
      const transactionId = formTransactionId || started?.data?.transactionId;
      if (!transactionId) { setError("This authentication method did not return a transaction."); return; }
      // The transaction schema is authoritative; show newly requested fields before sending credentials.
      const action = requestedAction ? schema.actions?.find(item => item.key === requestedAction) : undefined;
      const actionFields = action?.fieldIds ? schema.fields.filter(field => action.fieldIds!.includes(field.id)) : schema.fields;
      if (actionFields.some(field => field.required && !field.readOnly && (submittedValues[field.id] === undefined || submittedValues[field.id] === ""))) {
        setFormTransactionId(transactionId); return;
      }
      if (requestedAction) {
        if (!action) { setError("This form action is no longer available."); return; }
        setFormTransactionId(transactionId);
        const values = Object.fromEntries(Object.entries(submittedValues).filter(([key]) => actionFields.some(field => field.id === key)));
        const result = await client.invoke({ transactionId, action: requestedAction, values });
        if (revision !== selectionRevision.current) return;
        if (result.error) { setError(result.error.message); return; }
        if (result.data.completionTicket) {
          const finished = await client.finish({ transactionId, completionTicket: result.data.completionTicket });
          setFormTransactionId(null);
          setFormSchema(null); setFormChallenge(null);
          if (finished.error) {
            if (finished.error.code === "link_required") setPendingLink(true);
            setError(finished.error.code === "link_required" ? "Sign in to your existing account again to link this method." : finished.error.message);
            return;
          }
          setFormValues({}); onSuccess?.(finished.data.user); return;
        }
        if (result.data.form) {
          const next = result.data.form;
          setFormSchema(next);
          setFormValues(previous => next.notice?.kind === 'error'
            ? Object.fromEntries(Object.entries(previous).filter(([id]) => next.fields.some(field => field.id === id && !field.secret && !['password', 'otp'].includes(field.type))))
            : {});
        }
        if (result.data.challenge) setFormChallenge(result.data.challenge);
        return;
      }
      setFormTransactionId(null); // complete consumes once; retry always begins a new transaction.
      const result = await client.complete({ transactionId, values: submittedValues });
      if (revision !== selectionRevision.current) return;
      if (result.error) {
        if (result.error.code === "link_required") setPendingLink(true);
        setError(result.error.message); await refreshIfUnavailable(result.error); return;
      }
      if (result.data.verificationRequired) {
        setFormValues({}); setMode("login");
        setNotice(result.data.message || "Please verify your email, then sign in."); return;
      }
      if (!result.data.user) { setError("Platform session was not established"); return; }
      setFormValues({}); onSuccess?.(result.data.user);
    } finally {
      if (revision === selectionRevision.current) {
        setBusy(false);
        setFormValues(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !attemptSchema.fields.some(field => field.id === key && (field.secret || field.type === "password" || field.type === "otp")))));
      }
    }
  };

  const startChallenge = async () => {
    if (!client || !passwordMethod) return;
    const revision = selectionRevision.current;
    setBusy(true); setError(null); setFormValues({});
    const result = await client.begin({ connectionKey: passwordMethod.connectionKey });
    if (revision !== selectionRevision.current) return;
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    if (!result.data.challenge) { setError("This method did not return a challenge."); return; }
    setFormChallenge(result.data.challenge); setFormSchema(result.data.form || result.data.challenge.form || null);
    setFormTransactionId(result.data.transactionId);
  };

  useEffect(() => {
    if (!client || !formTransactionId || !formChallenge) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    const id = formTransactionId;
    void client.subscribeChallenge(id, next => {
      if (!active) return;
      setFormChallenge(next);
      if (next.status === "confirmed" && !activeSchema?.fields.some(field => !field.readOnly && !["qrcode", "device-approval"].includes(field.type))) {
        setBusy(true);
        // Progress alone is not a session. Completion verifies proof and sets this browser's cookies.
        void client.complete({ transactionId: id, values: {} }).then(result => {
          if (!active) return;
          setBusy(false); setFormTransactionId(null);
          if (result.error) setError(result.error.message);
          else if (result.data.user) onSuccess?.(result.data.user);
        });
      } else if (["expired", "rejected"].includes(next.status)) setFormTransactionId(null);
    }, { ...formChallenge.polling, onError: error => { if (active) { setError(error.message); setFormTransactionId(null); } } }).then(stop => { unsubscribe = stop; if (!active) stop(); });
    return () => { active = false; unsubscribe?.(); };
  }, [client, formTransactionId]);

  const customFields = new Map(activeSchema?.fields.map(field => {
    const value = formValues[field.id];
    const onChange = (next: unknown) => setFormValues(previous => ({ ...previous, [field.id]: next }));
    const context: AuthFieldRenderContext = { form: activeSchema, challenge: formChallenge || undefined, operation: effectiveMode === "register" ? "signUp" : "signIn", busy };
    return [field.id, renderField?.(field, value, onChange, context) ?? fieldRenderers[field.renderer || field.type]?.(field, value, onChange, context)];
  }));
  const unsupportedField = (field: AuthFormField) => (field.renderer || ["custom", "captcha"].includes(field.type)) && customFields.get(field.id) == null;
  const renderSchemaField = (field: AuthFormField) => {
    const value = formValues[field.id];
    const onChange = (next: unknown) => setFormValues(previous => ({ ...previous, [field.id]: next }));
    const custom = customFields.get(field.id);
    if (custom !== undefined && custom !== null) return custom;
    const common = { id: `${formId}-field-${field.id}`, 'aria-describedby': field.help ? `${formId}-field-${field.id}-help` : undefined,
      value: value === undefined ? '' : value as any, required: field.required, placeholder: field.placeholder, onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange(event.target.value) };
    if (!field.renderer && field.type === "qrcode") return formChallenge?.payload ? <QRCodeSVG value={formChallenge.payload} title={field.label} size={192} marginSize={4} /> : <p role="status">Start this method to display a code.</p>;
    if (!field.renderer && field.type === "device-approval") return <p role="status">Confirm this request on your device.</p>;
    if (field.renderer || ["custom", "captcha"].includes(field.type)) return <p role="alert">No local renderer is registered for {field.label}.</p>;
    if (field.type === "select") return <select {...common as any} style={fieldStyle}><option value="">Choose an option</option>{(field.options || []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
    if (field.type === "checkbox") return <input id={common.id} aria-describedby={common['aria-describedby']} type="checkbox" checked={Boolean(value)} onChange={event => onChange(event.target.checked)} />;
    return <input {...common as any} style={fieldStyle} readOnly={field.readOnly} type={field.type === "password" ? "password" : field.type === "number" ? "number" : field.validation?.format === "email" ? "email" : field.validation?.format === "phone" ? "tel" : "text"} inputMode={field.inputMode as any}
      autoComplete={field.type === "password" ? effectiveMode === "register" ? "new-password" : "current-password" : field.type === "otp" ? "one-time-code" : undefined}
      minLength={field.validation?.length ?? field.validation?.minLength}
      min={field.validation?.min} max={field.validation?.max}
      maxLength={typeof field.validation?.maxLength === "number" ? field.validation.maxLength : field.validation?.length} />;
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
    if ("verificationRequired" in result.data && result.data.verificationRequired) setNotice(result.data.message || "Please verify your account, then sign in.");
    else if (result.data.user) onSuccess?.(result.data.user);
  };

  const restartForm = async () => {
    if (client && formTransactionId) await client.cancel(formTransactionId);
    setFormTransactionId(null); setFormSchema(null); setFormChallenge(null); setFormValues({}); setError(null); setNotice(null);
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

  return <section className={className} style={{ ...shell, ...style }} aria-label="Authentication">
    {slots.header}
    <h2 style={{ margin: "0 0 6px", fontSize: 26, lineHeight: 1.2 }}>{title}</h2>
    <p style={{ margin: "0 0 24px", color: "#516074", fontSize: 14 }}>Use an available method for this project.</p>
    {pendingLink && <p role="status" style={{ color: "#2155a5", fontSize: 14 }}>This sign-in method needs confirmation from your existing account. Sign in to that account again, then complete linking.</p>}
    {error && <p role="alert" style={{ color: "#a73434", fontSize: 13 }}>{error}</p>}
    {notice && <p role="status" style={{ color: "#2155a5", fontSize: 14 }}>{notice}</p>}

    {state.status === "authenticated" && <div aria-live="polite">
      <p>Signed in as {state.user?.nickname || state.user?.username || state.user?.email || state.user?.phone || "your account"}.</p>
      {pendingLink && <button type="button" style={primary} disabled={busy || !client} onClick={() => { void completeLink(); }}>{busy ? "Please wait…" : "Complete account linking"}</button>}
      <button type="button" style={secondary} onClick={() => { void client?.signOut(); }}>Sign out</button>
    </div>}

    {state.status !== "authenticated" && <>
      {slots.beforeForm}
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
      {!configError && passwordMethods.length > 0 && <>
        {redirectMethods.length > 0 && <p style={{ textAlign: "center", color: "#64748b", fontSize: 13, margin: "14px 0" }}>or use another method</p>}
        {(passwordMethods.length > 1 || passwordSelectionMissing) && <div style={{ marginBottom: 12 }}><label htmlFor={`${formId}-connection`} style={label}>Sign-in method</label><select id={`${formId}-connection`} value={passwordMethod?.connectionKey || ""} disabled={busy} onChange={event => resetSelection(event.target.value)} style={field}>{passwordSelectionMissing && <option value="" disabled>Choose a sign-in method</option>}{passwordMethods.map(method => <option key={method.connectionKey} value={method.connectionKey}>{method.name}</option>)}</select></div>}
        {passwordSelectionMissing && <p role="status">The selected sign-in method is no longer available. Choose another method to continue.</p>}
        {passwordMethod?.mode === "form" && passwordMethod.challenge !== undefined && !formTransactionId && <button type="button" style={primary} disabled={busy || !client} onClick={() => { void startChallenge(); }}>Start {passwordMethod.name}</button>}
        {formChallenge && <div aria-live="polite">
          {formChallenge.kind === "qrcode" && formChallenge.payload && !activeSchema?.fields.some(field => field.type === "qrcode") && <QRCodeSVG value={formChallenge.payload} title="Scan to sign in" size={192} marginSize={4} />}
          <p role="status">{({ pending: "Waiting for confirmation", scanned: "Code scanned", confirming: "Confirm on your device", confirmed: "Confirmation received", expired: "Request expired. Start again.", rejected: "Request rejected. Start again." })[formChallenge.status]}</p>
        </div>}
        {passwordMethod?.mode === "custom-ui" && <CustomLogin key={passwordMethod.connectionKey + ":" + passwordMethod.ui?.componentKey} client={client} method={passwordMethod} registry={loginUi} onSuccess={onSuccess} onBusy={setBusy} />}
        {passwordMethod?.mode === "form" && activeSchema && <form onSubmit={event => { void submitForm(event); }} aria-label={passwordMethod.name}>
          {activeSchema.notice && <p role={activeSchema.notice.kind === "error" ? "alert" : "status"} style={{ color: activeSchema.notice.kind === 'error' ? '#a73434' : '#2155a5', fontSize: 13 }}>{activeSchema.notice.message}</p>}
          <fieldset disabled={busy || !client} style={{ border: 0, margin: 0, padding: 0 }}>
          {activeSchema.fields.map(field => <div key={field.id}>
            <label style={{ ...label, marginTop: 12 }}>{field.label}{renderSchemaField(field)}</label>
            {field.help && <p id={`${formId}-field-${field.id}-help`} style={{ margin: '4px 0 12px', color: '#516074', fontSize: 12, lineHeight: 1.5 }}>{field.help}</p>}
          </div>)}
          {activeSchema.fields.length === 0 && !activeSchema.actions ? <button type="button" style={primary} onClick={() => { void restartForm(); }}>重新开始</button> : !formChallenge || activeSchema.fields.some(field => !field.readOnly && !["qrcode", "device-approval"].includes(field.type)) ? activeSchema.actions ? activeSchema.actions.map(action => <button key={action.key} type="submit" formNoValidate data-auth-action={action.key} style={primary} disabled={busy || activeSchema.fields.some(unsupportedField) || !!action.availableAt && Date.parse(action.availableAt) > (clock || Date.now())}>{busy ? "Please wait…" : action.availableAt && Date.parse(action.availableAt) > (clock || Date.now()) ? action.label + " (" + Math.ceil((Date.parse(action.availableAt) - (clock || Date.now())) / 1000) + "s)" : action.label}</button>) : <button type="submit" style={primary} disabled={busy || activeSchema.fields.some(unsupportedField)}>{busy ? "Please wait…" : effectiveMode === "register" ? "Create account" : activeSchema.submitLabel || "Continue"}</button> : null}
          </fieldset>

        </form>}
        {passwordMethod?.mode === "form" && !activeSchema && policy && selectedKind && <>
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
        </>}
        {registrationEnabled && <button type="button" disabled={busy} onClick={() => { if (client && formTransactionId) void client.cancel(formTransactionId); setMode(mode === "login" ? "register" : "login"); setError(null); setNotice(null); setFormTransactionId(null); setFormSchema(null); setFormValues({}); setPassword(""); }} style={{ border: 0, background: "transparent", color: "#2155a5", cursor: "pointer", marginTop: 16, padding: 0 }}>
          {effectiveMode === "login" ? "Create an account" : "Already have an account? Sign in"}
        </button>}
      </>}
      {slots.afterForm}
    </>}
    {slots.footer}
  </section>;
}
