"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, FormEvent, ChangeEvent, ReactNode } from "react";
import type { AuthChallengeSchema, AuthError, AuthFormField, AuthFormSchema, AuthLoginDiscovery, AuthMethod, AuthUser, IdentifierKind } from "@mosaic-base/auth-sdk";
import { QRCodeSVG } from "qrcode.react";
import { CustomLogin } from "./CustomLogin";
import { preloadMfLoginRemote } from "./mf-login-loader";
import { useAuth } from "./AuthProvider";
import { AuthMethodIcon, type AuthMethodIconRenderer } from "./AuthMethodIcon";
import { appearanceStyle, authStyles, type AuthAppearance } from "./appearance";

export interface AuthFieldRenderContext {
  form: AuthFormSchema;
  challenge?: AuthChallengeSchema;
  operation: "signIn" | "signUp";
  busy: boolean;
}

export interface AuthPanelProps {
  className?: string;
  style?: CSSProperties;
  appearance?: AuthAppearance;
  renderMethodIcon?: AuthMethodIconRenderer;
  connectionKey?: string;
  slots?: { header?: ReactNode; beforeForm?: ReactNode; afterForm?: ReactNode; footer?: ReactNode };
  title?: string;
  titleLevel?: 1 | 2;
  messages?: Readonly<Record<string, string>>;
  messageLocales?: Readonly<Record<string, string | undefined>>;
  initialMode?: "login" | "register";
  /** Identifier-first entry: ask for an email first and route known enterprise domains to their SSO. */
  identifierFirst?: boolean;
  /** A broker has requested fresh authentication even if this browser has a local session. */
  requireFreshSignIn?: boolean;
  onSuccess?: (user: AuthUser) => void;
  onRedirect?: (url: string, realm?: string) => void;
  fieldRenderers?: Record<string, (field: AuthFormField, value: unknown, onChange: (value: unknown) => void, context: AuthFieldRenderContext) => ReactNode>;
  renderField?: (field: AuthFormField, value: unknown, onChange: (value: unknown) => void, context: AuthFieldRenderContext) => ReactNode | null;
}

const shell: CSSProperties = { boxSizing: "border-box", width: "min(100%, 420px)", margin: "0 auto", padding: "var(--auth-spacing)", border: "1px solid var(--auth-border-color)", borderRadius: "calc(var(--auth-border-radius) + 6px)", background: "var(--auth-background-color)", color: "var(--auth-text-color)", boxShadow: "0 16px 45px rgba(22, 32, 54, .08)", overflowWrap: "anywhere" };
const field: CSSProperties = { boxSizing: "border-box", width: "100%", minHeight: 44, border: "1px solid var(--auth-border-color)", borderRadius: "var(--auth-border-radius)", padding: "10px 12px", color: "var(--auth-text-color)", background: "var(--auth-input-background-color)", fontSize: 15 };
const fieldStyle = field;
const primary: CSSProperties = { ...field, border: "none", background: "var(--auth-accent-color)", color: "var(--auth-accent-text-color, var(--auth-background-color))", fontWeight: 650, cursor: "pointer", marginTop: 8 };
const secondary: CSSProperties = { ...field, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 12, overflowWrap: "anywhere" };
const label: CSSProperties = { display: "block", marginBottom: 6, fontSize: 13, fontWeight: 600 };
export function AuthPanel({ className, style, appearance, renderMethodIcon, connectionKey, slots = {}, title = "Sign in", titleLevel = 2, messages, messageLocales, initialMode = "login", identifierFirst = false, requireFreshSignIn = false, onSuccess, onRedirect, fieldRenderers = {}, renderField }: AuthPanelProps) {
  const { client, loginUi, state, config, configError, loadingConfig, reloadConfig, locale } = useAuth();
  const [freshSignInCompleted, setFreshSignInCompleted] = useState(false);
  const showSignedIn = state.status === "authenticated" && (!requireFreshSignIn || freshSignInCompleted);
  const formId = useId();
  const Heading = titleLevel === 1 ? "h1" : "h2";
  function t(key: string, fallback: string, variables?: Record<string, string>) {
    const value = messages?.[key] || fallback;
    return variables ? value.replace(/\{([\w]+)\}/g, (match, token: string) => variables[token] ?? match) : value;
  }

  function errorText(error: Pick<AuthError, "message" | "code" | "status">) {
    if (error.code === "link_required") return t("auth.linkHelp", error.message);
    if (error.status === 403) return t("auth.permission", error.message);
    return t("auth.error", error.message);
  }

  function identifierText(kind: IdentifierKind) {
    return t("auth." + kind, kind === "email" ? "Email" : kind === "phone" ? "Phone" : "Username");
  }
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [kind, setKind] = useState<IdentifierKind | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingLink, updatePendingLink] = useState(false);
  const linkPending = useRef(false);
  const activePanel = useRef(true);
  useEffect(() => {
    activePanel.current = true;
    return () => { activePanel.current = false; };
  }, []);
  function setPendingLink(required: boolean) {
    linkPending.current = required;
    updatePendingLink(required);
  }
  function finishSignIn(user: AuthUser) {
    if (!activePanel.current) return;
    setFreshSignInCompleted(true);
    if (!linkPending.current) onSuccess?.(user);
  }
  const [selectedConnectionKey, setSelectedConnectionKey] = useState<string | null | undefined>(undefined);
  const [formSchema, setFormSchema] = useState<AuthFormSchema | null>(null);
  const [formChallenge, setFormChallenge] = useState<AuthChallengeSchema | null>(null);
  const [formTransactionId, setFormTransactionId] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [clock, setClock] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<AuthLoginDiscovery | null>(null);
  const [discoveryChecked, setDiscoveryChecked] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const selectionRevision = useRef(0);
  const methodChoices = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!client || typeof window === "undefined" || new URLSearchParams(window.location.search).get("auth_link") !== "required") return;
    let active = true;
    void client.getPendingLink().then((result) => { if (active) setPendingLink(!result.error && result.data.required); });
    return () => { active = false; };
  }, [client]);

  const methods = [...(config?.methods || [])].sort((a, b) => a.displayOrder - b.displayOrder || a.connectionKey.localeCompare(b.connectionKey));
  const contentMethods = methods.filter(method => method.mode !== "redirect");
  const redirectMethods = methods.filter(method => method.mode === "redirect");
  const preferredKey = connectionKey || config?.defaultConnectionKey;
  const defaultMethod = connectionKey && !methods.some(method => method.connectionKey === connectionKey) ? undefined
    : contentMethods.find(method => method.connectionKey === preferredKey) || contentMethods.find(method => method.mode === "form") || contentMethods[0];
  // Showing a form is safe during SSR; custom components begin only after explicit selection.
  const selectedMethod = selectedConnectionKey == null ? defaultMethod : contentMethods.find(method => method.connectionKey === selectedConnectionKey);
  const customActive = selectedMethod?.mode === "custom-ui" && selectedConnectionKey === selectedMethod.connectionKey;
  const singleCustomUi = methods.length === 1 && contentMethods.length === 1 && defaultMethod?.mode === "custom-ui";
  useEffect(() => {
    for (const method of methods) {
      if (method.mode === "custom-ui" && method.ui?.mfCapability) {
        preloadMfLoginRemote(method.ui);
      }
    }
  }, [config]);
  useEffect(() => {
    if (selectedConnectionKey === undefined && singleCustomUi && defaultMethod) {
      setSelectedConnectionKey(defaultMethod.connectionKey);
    }
  }, [selectedConnectionKey, singleCustomUi, defaultMethod]);
  const selectedTabId = selectedMethod ? `${formId}-tab-${contentMethods.indexOf(selectedMethod)}` : undefined;
  const selectionMissing = !!config && (typeof selectedConnectionKey === "string" && !selectedMethod || selectedConnectionKey === undefined && !!connectionKey && !defaultMethod);
  useEffect(() => {
    const tabs = methodChoices.current;
    const active = tabs?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    if (!tabs || !active) return;
    if (selectedConnectionKey !== undefined) active.focus({ preventScroll: true });
    const container = tabs.getBoundingClientRect(), tab = active.getBoundingClientRect();
    if (tab.left < container.left) tabs.scrollLeft -= container.left - tab.left;
    else if (tab.right > container.right) tabs.scrollLeft += tab.right - container.right;
  }, [selectedConnectionKey, selectedMethod?.connectionKey]);
  const policy = selectedMethod?.credentialRequest;
  const identifierKinds = policy?.identifierKinds || [];
  const selectedKind = kind && identifierKinds.includes(kind) ? kind : identifierKinds[0];
  const activeSchema = formSchema || formChallenge?.form || selectedMethod?.form || null;
  const registrationEnabled = activeSchema ? activeSchema.operations?.includes("signUp") === true : policy?.registrationEnabled === true;
  const effectiveMode = mode === "register" && registrationEnabled ? "register" : "login";
  useEffect(() => {
    const next = activeSchema?.actions?.map(action => Date.parse(action.availableAt || "")).filter(Number.isFinite) || [];
    if (!next.some(value => value > Date.now())) return;
    setClock(Date.now());
    const timer = setInterval(() => { const now = Date.now(); setClock(now); if (!next.some(value => value > now)) clearInterval(timer); }, 500);
    return () => clearInterval(timer);
  }, [activeSchema]);
  const resetSelection = (connectionKey: string | null) => {
    selectionRevision.current += 1;
    if (client && formTransactionId) void client.cancel(formTransactionId);
    setSelectedConnectionKey(connectionKey); setKind(null); setIdentifier(""); setPassword("");
    setFormSchema(null); setFormChallenge(null); setFormTransactionId(null); setFormValues({});
    setMode("login"); setError(null); setNotice(null);
  };

  const refreshIfUnavailable = async (authError: AuthError) => {
    if (authError.code === "method_unavailable" || authError.status === 404) await reloadConfig();
  };

  const startRedirect = async (connectionKey: string, realmKey?: string) => {
    if (!client) return;
    setBusy(true); setError(null);
    // realmKey 来自服务端发现应答(跨 Realm 企业 SSO);缺省走本入口 Realm。
    const result = await client.begin({ connectionKey, ...(realmKey ? { realmKey } : {}) });
    if (!activePanel.current) return;
    if (result.error) {
      setError(errorText(result.error));
      await refreshIfUnavailable(result.error);
      setBusy(false);
      return;
    }
    if (result.data.mode !== "redirect" || !result.data.authorizationUrl) {
      setError("This authentication method requires a different mode.");
      setBusy(false);
      return;
    }
    if (onRedirect) onRedirect(result.data.authorizationUrl, realmKey ?? state.realmKey ?? undefined);
    else window.location.assign(result.data.authorizationUrl);
  };

  /** 标识符优先发现:服务端只按域名配置应答,本地不缓存、不推断任何路由结论。 */
  const runDiscovery = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !identifier.trim() || discovering) return;
    setDiscovering(true); setError(null);
    const result = await client.discover(identifier.trim(), locale);
    if (!activePanel.current) return;
    setDiscovering(false);
    if (result.error) { setError(errorText(result.error)); return; }
    setDiscovery(result.data); setDiscoveryChecked(true);
    // enforced 域名:入口层只提供企业 IdP 路由,直接发起跳转,不展示本地凭据表单。
    if (result.data.mode === "sso" && result.data.enforced === true) await startRedirect(result.data.connectionKey!, result.data.realmKey);
  };

  const resetDiscovery = () => {
    setDiscovery(null); setDiscoveryChecked(false); setError(null); setNotice(null);
  };

  const enforcedSsoRoute = discovery?.mode === "sso" && discovery.enforced === true;
  const effectiveIdentifierFirst = identifierFirst && !singleCustomUi;
  const showMethodList = !effectiveIdentifierFirst || (discoveryChecked && !enforcedSsoRoute);

  const submitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!client || !selectedMethod || !activeSchema) return;
    if (selectedMethod.challenge !== undefined && !formTransactionId) { await startChallenge(); return; }
    const requestedAction = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-auth-action") || activeSchema.actions?.[0]?.key;
    const revision = selectionRevision.current;
    const submittedValues = { ...formValues };
    let attemptSchema = activeSchema;
    setBusy(true); setError(null); setNotice(null);
    try {
      const started = formTransactionId ? null : await client.begin({ connectionKey: selectedMethod.connectionKey, operation: effectiveMode === "register" ? "signUp" : "signIn" });
      if (started?.error) { setError(errorText(started.error)); await refreshIfUnavailable(started.error); return; }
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
        if (result.error) { setError(errorText(result.error)); return; }
        if (result.data.completionTicket) {
          const finished = await client.finish({ transactionId, completionTicket: result.data.completionTicket });
          setFormTransactionId(null);
          setFormSchema(null); setFormChallenge(null);
          if (finished.error) {
            if (finished.error.code === "link_required") setPendingLink(true);
            setError(finished.error.code === "link_required" ? t("auth.linkHelp", "Sign in to your existing account again to link this method.") : errorText(finished.error));
            return;
          }
          setFormValues({}); finishSignIn(finished.data.user); return;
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
        setError(errorText(result.error)); await refreshIfUnavailable(result.error); return;
      }
      if (result.data.verificationRequired) {
        setFormValues({}); setMode("login");
        setNotice(result.data.message || "Please verify your email, then sign in."); return;
      }
      if (!result.data.user) { setError("Platform session was not established"); return; }
      setFormValues({}); finishSignIn(result.data.user);
    } finally {
      if (revision === selectionRevision.current) {
        setBusy(false);
        setFormValues(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !attemptSchema.fields.some(field => field.id === key && (field.secret || field.type === "password" || field.type === "otp")))));
      }
    }
  };

  const startChallenge = async () => {
    if (!client || !selectedMethod) return;
    const revision = selectionRevision.current;
    setBusy(true); setError(null); setFormValues({});
    const result = await client.begin({ connectionKey: selectedMethod.connectionKey });
    if (revision !== selectionRevision.current) return;
    setBusy(false);
    if (result.error) { setError(errorText(result.error)); return; }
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
          if (result.error) setError(errorText(result.error));
          else if (result.data.user) finishSignIn(result.data.user);
        });
      } else if (["expired", "rejected"].includes(next.status)) setFormTransactionId(null);
    }, { ...formChallenge.polling, onError: error => { if (active) { setError(errorText(error)); setFormTransactionId(null); } } }).then(stop => { unsubscribe = stop; if (!active) stop(); });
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
    if (!field.renderer && field.type === "qrcode") return formChallenge?.payload ? <QRCodeSVG value={formChallenge.payload} title={field.label} size={192} marginSize={4} /> : <p role="status">{t("auth.showCode", "Start this method to display a code.")}</p>;
    if (!field.renderer && field.type === "device-approval") return <p role="status">{t("auth.deviceApproval", "Confirm this request on your device.")}</p>;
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
    if (!client || !selectedMethod || !policy || !selectedKind) return;
    setBusy(true); setError(null);
    const result = effectiveMode === "login"
      ? await client.signInWithPassword({ connectionKey: selectedMethod.connectionKey, identifier: { kind: selectedKind, value: identifier }, password })
      : await client.register({ connectionKey: selectedMethod.connectionKey, [selectedKind]: identifier, password });
    if (result.error) {
      if (result.error.code === "link_required") setPendingLink(true);
      setError(result.error.code === "link_required" ? t("auth.linkHelp", "Sign in to your existing account again to link this method.") : errorText(result.error));
      await refreshIfUnavailable(result.error);
      setBusy(false);
      return;
    }
    setBusy(false);
    setPassword("");
    if ("verificationRequired" in result.data && result.data.verificationRequired) setNotice(result.data.message || "Please verify your account, then sign in.");
    else if (result.data.user) finishSignIn(result.data.user);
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
      setError(result.error.status === 403 ? t("auth.linkSignOut", "Sign out, then sign in to your existing account again before linking.") : errorText(result.error));
      return;
    }
    setPendingLink(false);
    finishSignIn(result.data.user);
  };

  return <section className={["mosaic-auth", className].filter(Boolean).join(" ")} data-theme={appearance?.theme || "system"} data-variant={appearance?.variant || "card"} style={{ ...shell, ...(appearance?.variant === "embedded" ? { border: 0, boxShadow: "none", padding: 0, borderRadius: 0, background: "transparent" } : {}), ...appearanceStyle(appearance), ...style }} aria-label={t("auth.name", "Authentication")}>
    <style>{authStyles}</style>
    {slots.header}
  <Heading className="auth-heading" lang={messageLocales?.[initialMode === "register" ? "auth.register" : "site.signInTitle"]}>{title}</Heading>
    {methods.length > 1 && <p className="auth-intro">{t("auth.choose", "Choose how you’d like to sign in.")}</p>}
    {pendingLink && <p role="status" style={{ color: "var(--auth-accent-color)", fontSize: 14 }}> {t("auth.linkHelp", "This sign-in method needs confirmation from your existing account. Sign in to that account again, then complete linking.")}</p>}
    {error && <p role="alert" style={{ color: "var(--auth-error-color)", fontSize: 13 }}>{error}</p>}
    {notice && <p role="status" style={{ color: "var(--auth-accent-color)", fontSize: 14 }}>{notice}</p>}

    {showSignedIn && <div aria-live="polite">
      <p>{t("auth.signedIn", "Signed in as {name}.", { name: state.user?.nickname || state.user?.username || state.user?.email || state.user?.phone || t("auth.account", "your account") })}</p>
      {pendingLink && <button type="button" style={primary} disabled={busy || !client} onClick={() => { void completeLink(); }}>{busy ? t("auth.wait", "Please wait…") : t("auth.completeLink", "Complete account linking")}</button>}
      <button type="button" style={secondary} onClick={() => { void client?.signOut(); }}> {t("site.signOut", "Sign out")}</button>
    </div>}

    {!showSignedIn && <>
      {slots.beforeForm}
      {state.status === "unavailable" && <p role="alert" style={{ color: "var(--auth-error-color)" }}>{t("auth.sessionUnavailable", "Session status is temporarily unavailable. Try again.")}</p>}
      {loadingConfig && !config && <p role="status">{t("auth.methodsLoading", "Loading sign-in methods…")}</p>}
      {configError && <div role="alert" style={{ color: "var(--auth-error-color)" }}>
        <p>{t("auth.methodsUnavailable", "Sign-in methods are temporarily unavailable.")}</p>
        <button type="button" onClick={() => { void reloadConfig(); }}>{t("site.retry", "Retry")}</button>
      </div>}
      {!loadingConfig && !configError && methods.length === 0 && <div role="status">
        <p>{t("auth.noMethods", "No sign-in methods are enabled for this project.")}</p>
        <button type="button" onClick={() => { void reloadConfig(); }}>{t("site.retry", "Check again")}</button>
      </div>}
      {effectiveIdentifierFirst && !discoveryChecked && <form onSubmit={event => { void runDiscovery(event); }} aria-label={t("auth.lookup", "Email sign-in lookup")}>
        <label htmlFor={`${formId}-lookup`} style={{ ...label, marginTop: 12 }}>{t("auth.email", "Email")}</label>
        <input id={`${formId}-lookup`} type="email" value={identifier} onChange={event => setIdentifier(event.target.value)} autoComplete="email" style={field} required disabled={discovering} />
        <button type="submit" style={primary} disabled={busy || discovering || !client}>{discovering ? t("auth.wait", "Please wait…") : t("auth.continue", "Continue")}</button>
      </form>}
      {effectiveIdentifierFirst && discoveryChecked && <div style={{ margin: "12px 0" }}>
        {discovery?.mode === "sso" && <p role="status" style={{ color: "var(--auth-accent-color)", fontSize: 14, margin: "0 0 6px" }}>{t("auth.enterprise", "Enterprise sign-in: {name}", { name: discovery.displayName || "" })}</p>}
        {discovery?.mode === "sso" && !discovery.enforced && <button type="button" style={primary} disabled={busy || !client} onClick={() => { void startRedirect(discovery.connectionKey!, discovery.realmKey); }}>{t("auth.continueWith", "Continue with {name}", { name: discovery.displayName || "" })}</button>}
        <button type="button" style={{ border: 0, background: "transparent", color: "var(--auth-accent-color)", cursor: "pointer", padding: 0, fontSize: 13 }} onClick={resetDiscovery}>{t("auth.useAnotherEmail", "Use a different email")}</button>
      </div>}
      {!configError && showMethodList && contentMethods.length > 0 && !(singleCustomUi && customActive) && <div ref={methodChoices} role="tablist" aria-label={t("auth.methods", "Sign-in methods")} className="auth-method-tabs" onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'));
        if (!tabs.length) return;
        const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + ((event.key === "ArrowRight") === (getComputedStyle(event.currentTarget).direction !== "rtl") ? 1 : -1) + tabs.length) % tabs.length;
        event.preventDefault(); tabs[next]?.focus();
      }}>
        {contentMethods.map((method, index) => <button key={method.connectionKey} id={`${formId}-tab-${index}`} type="button" role="tab" className="auth-method-tab" data-auth-connection={method.connectionKey} data-testid={`auth-${method.mode}-${method.connectionKey}`} aria-selected={selectedMethod?.connectionKey === method.connectionKey} aria-controls={`${formId}-panel`} tabIndex={selectedMethod?.connectionKey === method.connectionKey || !selectedMethod && index === 0 ? 0 : -1} title={method.name} lang={method.nameLocale} disabled={busy || !client} onClick={() => { if (selectedMethod?.connectionKey !== method.connectionKey || method.mode === "custom-ui" && !customActive) resetSelection(method.connectionKey); }}>
          {method.name}
        </button>)}
      </div>}
      {!configError && showMethodList && selectionMissing && <p role="status">{t("auth.methodRemoved", "The selected sign-in method is no longer available. Choose another method to continue.")}</p>}
      {!configError && showMethodList && selectedMethod && <div role="tabpanel" id={`${formId}-panel`} aria-labelledby={selectedTabId} className="auth-method-content">
        {selectedMethod?.mode === "form" && selectedMethod.challenge !== undefined && !formTransactionId && <button type="button" style={primary} disabled={busy || !client} onClick={() => { void startChallenge(); }}>{t("auth.startMethod", "Start {name}", { name: selectedMethod.name })}</button>}
        {formChallenge && <div aria-live="polite">
          {formChallenge.kind === "qrcode" && formChallenge.payload && !activeSchema?.fields.some(field => field.type === "qrcode") && <QRCodeSVG value={formChallenge.payload} title={t("auth.scan", "Scan to sign in")} size={192} marginSize={4} />}
          <p role="status">{t("auth.challenge." + formChallenge.status, ({ pending: "Waiting for confirmation", scanned: "Code scanned", confirming: "Confirm on your device", confirmed: "Confirmation received", expired: "Request expired. Start again.", rejected: "Request rejected. Start again." })[formChallenge.status])}</p>
        </div>}
        {selectedMethod.mode === "custom-ui" && (customActive ? <div className="auth-custom-content"><CustomLogin key={selectedMethod.connectionKey + ":" + selectedMethod.ui?.componentKey} client={client} method={selectedMethod} registry={loginUi} messages={messages} onSuccess={finishSignIn} onBusy={setBusy} onCancelled={() => resetSelection(null)} /></div> : <button type="button" style={primary} disabled={busy || !client} onClick={() => resetSelection(selectedMethod.connectionKey)}>{t("auth.startMethod", "Start {name}", { name: selectedMethod.name })}</button>)}
        {selectedMethod?.mode === "form" && activeSchema && <form onSubmit={event => { void submitForm(event); }} aria-label={selectedMethod.name}>
          {activeSchema.notice && <p role={activeSchema.notice.kind === "error" ? "alert" : "status"} style={{ color: activeSchema.notice.kind === 'error' ? 'var(--auth-error-color)' : 'var(--auth-accent-color)', fontSize: 13 }}>{activeSchema.notice.message}</p>}
          <fieldset disabled={busy || !client} style={{ border: 0, margin: 0, padding: 0 }}>
          {activeSchema.fields.map(field => <div key={field.id}>
            <label style={{ ...label, marginTop: 12 }}>{field.label}{renderSchemaField(field)}</label>
            {field.help && <p id={`${formId}-field-${field.id}-help`} style={{ margin: '4px 0 12px', color: 'var(--auth-muted-color)', fontSize: 12, lineHeight: 1.5 }}>{field.help}</p>}
          </div>)}
          {activeSchema.fields.length === 0 && !activeSchema.actions ? <button type="button" style={primary} onClick={() => { void restartForm(); }}>{t("auth.restart", "Start again")}</button> : !formChallenge || activeSchema.fields.some(field => !field.readOnly && !["qrcode", "device-approval"].includes(field.type)) ? activeSchema.actions ? activeSchema.actions.map(action => <button key={action.key} type="submit" formNoValidate data-auth-action={action.key} style={primary} disabled={busy || activeSchema.fields.some(unsupportedField) || !!action.availableAt && Date.parse(action.availableAt) > (clock || Date.now())}>{busy ? t("auth.wait", "Please wait…") : action.availableAt && Date.parse(action.availableAt) > (clock || Date.now()) ? action.label + " (" + Math.ceil((Date.parse(action.availableAt) - (clock || Date.now())) / 1000) + "s)" : action.label}</button>) : <button type="submit" style={primary} disabled={busy || activeSchema.fields.some(unsupportedField)}>{busy ? t("auth.wait", "Please wait…") : effectiveMode === "register" ? t("auth.register", "Create account") : activeSchema.submitLabel || t("auth.continue", "Continue")}</button> : null}
          </fieldset>

        </form>}
        {selectedMethod?.mode === "form" && !activeSchema && policy && selectedKind && <>
        <form onSubmit={(event) => { void submitPassword(event); }}>
          <label htmlFor={`${formId}-identifier`} style={label}>{identifierText(selectedKind)}</label>
          {identifierKinds.length > 1 && <select aria-label={t("auth.identifierType", "Identifier type")} value={selectedKind} onChange={(event) => { setKind(event.target.value as IdentifierKind); setIdentifier(""); }} style={{ ...field, marginBottom: 8 }}>
            {identifierKinds.map((option) => <option key={option} value={option}>{identifierText(option)}</option>)}
          </select>}
          <input id={`${formId}-identifier`} type={selectedKind === "email" ? "email" : selectedKind === "phone" ? "tel" : "text"} value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete={selectedKind === "email" ? "email" : "username"} style={field} required />
          <label htmlFor={`${formId}-password`} style={{ ...label, marginTop: 16 }}>{t("auth.password", "Password")}</label>
          <input id={`${formId}-password`} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={effectiveMode === "register" ? "new-password" : "current-password"} minLength={policy.password.minimumLength} maxLength={policy.password.maximumLength} style={field} required />
          {effectiveMode === "register" && <p style={{ margin: "8px 0", color: "var(--auth-muted-color)", fontSize: 12 }}>{t("auth.passwordLength", "Use {min}–{max} characters.", { min: String(policy.password.minimumLength), max: String(policy.password.maximumLength) })}</p>}
          <button type="submit" style={primary} disabled={busy || !client}>{busy ? t("auth.wait", "Please wait…") : effectiveMode === "register" ? t("auth.register", "Create account") : t("auth.signInPassword", "Sign in with password")}</button>
        </form>
        </>}
        {registrationEnabled && <button type="button" disabled={busy} onClick={() => { if (client && formTransactionId) void client.cancel(formTransactionId); setMode(mode === "login" ? "register" : "login"); setError(null); setNotice(null); setFormTransactionId(null); setFormSchema(null); setFormValues({}); setPassword(""); }} style={{ border: 0, background: "transparent", color: "var(--auth-accent-color)", cursor: "pointer", marginTop: 16, padding: 0 }}>
          {effectiveMode === "login" ? t("auth.createAccount", "Create an account") : t("auth.existingAccount", "Already have an account? Sign in")}
        </button>}
      </div>}
      {slots.afterForm}
      {!configError && showMethodList && redirectMethods.length > 0 && <>
        {contentMethods.length > 0 && <div className="auth-method-divider"><span>{t("auth.orContinue", "or continue with")}</span></div>}
        <div role="group" aria-label={t("auth.otherMethods", "Other sign-in methods")} className="auth-social-methods">
          {redirectMethods.map(method => <button key={method.connectionKey} type="button" className="auth-social-button" data-auth-connection={method.connectionKey} data-testid={`auth-redirect-${method.connectionKey}`} aria-label={t("auth.continueWith", "Continue with {name}", { name: method.name })} title={method.name} disabled={busy || !client} onClick={() => { void startRedirect(method.connectionKey); }}>
            <AuthMethodIcon method={method} render={renderMethodIcon} theme={appearance?.theme} />
          </button>)}
        </div>
      </>}
    </>}
    {slots.footer}
  </section>;
}
