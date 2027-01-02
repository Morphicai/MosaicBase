import {
  AuthClientOptions, AuthError, AuthEvent, AuthHttpRequest, AuthHttpTransport, AuthLoginDiscovery, AuthMethod, AuthPublicConfig,
  AuthResult, AuthState, AuthStateListener, AuthUser, PasswordSignInInput, RegistrationInput, AuthChallengeSchema, AuthChallengeListener, AuthAdapterResponse, AuthCustomUiDescriptor,
  AccountIdentifierSummary, ContactIdentifierKind,
} from "./types";

interface SessionResponse { authenticated: boolean; user: AuthUser | null; realmKey: string | null }
interface BeginResponse { transactionId: string; mode: "redirect" | "form" | "custom-ui"; authorizationUrl?: string; transactionToken?: string; ui?: AuthCustomUiDescriptor; form?: import("./types").AuthFormSchema; challenge?: AuthChallengeSchema }
interface UserResponse { user?: AuthUser; verificationRequired?: boolean; message?: string }
interface ApiEnvelope<T> { code: number; msg?: string; data: T }
interface ApiErrorBody { code?: string | number; msg?: string; message?: string; messageLocale?: string }

const success = <T>(data: T): AuthResult<T> => ({ data, error: null });
const failure = <T>(error: AuthError): AuthResult<T> => ({ data: null, error });
const invalidResponse = (message: string): AuthError => ({ code: "invalid_response", message, status: null, retryable: false });

/** Framework-neutral state machine. Each instance owns its own user and listeners. */
export class AuthClient {
  private state: Readonly<AuthState>;
  private config: AuthPublicConfig | null;
  private configRevision = 0;
  private readonly listeners = new Set<AuthStateListener>();
  private readonly unsubscribeInvalidation?: () => void;
  private verification: { revision: number; promise: Promise<AuthResult<{ user: AuthUser | null }>> } | null = null;
  private refreshFlight: Promise<AuthResult<{ user: AuthUser | null }>> | null = null;
  private restoreFlight: Promise<AuthResult<{ user: AuthUser | null }>> | null = null;
  private restoreAbort?: AbortController;
  private revision = 0;
  private disposed = false;
  private readonly transactionOwners = new Map<string, string>();
  private readonly challengeSubscriptions = new Set<() => void>();

  constructor(private readonly options: AuthClientOptions) {
    if (!options.realmKey || !options.transport) throw new Error("realmKey and transport are required");
    // Every operation, including late config/challenge responses, belongs to this instance.
    const transport = options.transport;
    this.options = { ...options, transport: { request: async <T>(request: AuthHttpRequest): Promise<AuthResult<T>> => {
      if (this.disposed) return failure(invalidResponse("Auth client has been disposed"));
      const result = await transport.request<T>(request);
      return this.disposed ? failure(invalidResponse("Auth client has been disposed")) : result;
    } } };
    this.state = freezeState(options.initialState?.realmKey === options.realmKey
      ? options.initialState
      : { status: "initializing", user: null, realmKey: options.realmKey });
    this.config = options.initialConfig?.realmKey === options.realmKey ? options.initialConfig : null;
    this.unsubscribeInvalidation = options.invalidation?.subscribe(() => {
      // Responses from before the signal cannot describe the current session.
      this.revision += 1;
      void this.getUser();
    });
  }

  getState(): Readonly<AuthState> { if (this.disposed) throw new Error('Auth client has been disposed'); return this.state; }
  getInitialConfig(): AuthPublicConfig | null { if (this.disposed) throw new Error('Auth client has been disposed'); return this.config; }

  onAuthStateChange(listener: AuthStateListener): () => void {
    if (this.disposed) throw new Error("Auth client has been disposed");
    this.listeners.add(listener);
    this.callListener(listener, "INITIALIZED");
    return () => { this.listeners.delete(listener); };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.restoreAbort?.abort();
    this.revision += 1;
    this.transactionOwners.clear();
    for (const stop of this.challengeSubscriptions) stop();
    this.unsubscribeInvalidation?.();
    this.options.invalidation?.close?.();
    this.listeners.clear();
  }

  async getConfig(locale?: string): Promise<AuthResult<AuthPublicConfig>> {
    const revision = ++this.configRevision;
    const result = await this.options.transport.request<AuthPublicConfig>({
      method: "GET", path: `/auth/realms/${encodeURIComponent(this.options.realmKey)}/public-config${locale ? `?locale=${encodeURIComponent(locale)}` : ""}`, noStore: true,
    });
    if (result.error) return result;
    const config = result.data;
    if (!config || config.realmKey !== this.options.realmKey || !Array.isArray(config.methods) || config.methods.some(method => !["form", "redirect", "custom-ui"].includes(method.mode) || method.mode === "custom-ui" && (
      !method.ui ||
      !/^[a-z][a-z0-9._:-]{0,63}$/.test(method.ui.componentKey) ||
      (method.ui.mfCapability !== undefined && !/^[a-z][a-z0-9._-]{0,127}$/.test(method.ui.mfCapability)) ||
      (method.ui.mfExpose !== undefined && !/^\.\/[A-Za-z0-9._/-]{1,63}$/.test(method.ui.mfExpose))
    ))) {
      return failure(invalidResponse("Auth configuration is invalid"));
    }
    if (config.defaultConnectionKey != null && (typeof config.defaultConnectionKey !== 'string' || !config.methods.some(method => method.connectionKey === config.defaultConnectionKey))) {
      return failure(invalidResponse('Default sign-in method is not published'));
    }
    if (!this.disposed && revision === this.configRevision) this.config = config;
    return success(config);
  }

  /**
   * 标识符优先登录发现:按邮箱域名把登录路由到企业身份源(命中即应跳转到 IdP)。
   * 服务端应答只取决于域名配置;本方法只校验形状,不缓存任何路由结论。
   */
  async discover(input: { identifier: string } | string, locale?: string): Promise<AuthResult<AuthLoginDiscovery>> {
    const identifier = typeof input === "string" ? input : input?.identifier;
    if (typeof identifier !== "string" || !identifier.trim()) {
      return failure({ code: "invalid_request", message: "A sign-in identifier is required", status: null, retryable: false });
    }
    const result = await this.options.transport.request<AuthLoginDiscovery>({ method: "POST",
      path: `/auth/discover${locale ? `?locale=${encodeURIComponent(locale)}` : ""}`, body: { identifier: identifier.trim() }, noStore: true });
    if (result.error) return result;
    const data = result.data;
    if (!data || !["default", "sso"].includes(data.mode) ||
        data.mode === "sso" && (typeof data.realmKey !== "string" || typeof data.connectionKey !== "string" ||
            typeof data.displayName !== "string" || typeof data.enforced !== "boolean")) {
      return failure(invalidResponse("Discovery response is invalid"));
    }
    return success(data);
  }

  async begin(input: { kind?: AuthMethod["kind"]; connectionKey?: string; operation?: "signIn" | "signUp" | "resetPassword"; realmKey?: string } = {}): Promise<AuthResult<{ mode: AuthMethod["mode"]; transactionId: string; authorizationUrl?: string; ui?: AuthCustomUiDescriptor; form?: import("./types").AuthFormSchema; challenge?: AuthChallengeSchema }>> {
    const operation = input.operation || 'signIn';
    // 发现路由的跨 Realm SSO:realmKey 来自服务端发现应答,方法存在性由服务端发布关系判定,
    // 不做本地 config 校验(目标 Realm 的方法本就不在本入口公开配置里)。
    if (input.realmKey && input.realmKey !== this.options.realmKey) {
      if (!input.connectionKey) return failure({ code: 'invalid_request', message: 'A connection key is required for a cross-realm sign-in route', status: null, retryable: false });
      const routed = await this.beginConnection(input.connectionKey, input.operation, input.realmKey);
      if (routed.error) return routed;
      return success({ mode: routed.data.mode, transactionId: routed.data.transactionId, authorizationUrl: routed.data.authorizationUrl, ui: routed.data.ui, form: routed.data.form, challenge: routed.data.challenge });
    }
    const method = await this.selectMethod(input.kind, undefined, input.connectionKey);
    if (method.error) return failure(method.error);
    if (operation !== 'signIn' && !method.data.form?.operations?.includes(operation)) return failure({ code: 'operation_unavailable', message: 'This sign-in method does not support the requested operation', status: null, retryable: false });
    const result = await this.beginConnection(method.data.connectionKey, input.operation);
    if (result.error) return result;
    if (result.data.mode !== method.data.mode) return failure(invalidResponse("Connection mode does not match its public method"));
    return success({ mode: result.data.mode, transactionId: result.data.transactionId, authorizationUrl: result.data.authorizationUrl, ui: result.data.ui || method.data.ui, form: result.data.form || method.data.form, challenge: result.data.challenge || method.data.challenge });
  }

  async complete(input: { transactionId: string; values: Record<string, unknown> }): Promise<AuthResult<{ user: AuthUser | null; verificationRequired?: boolean; message?: string }>> {
    const result = await this.options.transport.request<UserResponse>({ method: "POST", path: `/auth/transactions/${encodeURIComponent(input.transactionId)}/complete`, body: { values: input.values }, noStore: true });
    if (result.error) return result;
    this.transactionOwners.delete(input.transactionId);
    if (result.data.verificationRequired) return success({ user: null, verificationRequired: true, message: result.data.message });
    return this.verifyAfterSignIn();
  }

  /** Values and supplier steps belong to the adapter. No UI state is retained here. */
  async invoke(input: { transactionId: string; action: string; values?: Record<string, unknown> }): Promise<AuthResult<AuthAdapterResponse>> {
    const token = this.transactionOwners.get(input.transactionId);
    if (!token) return failure(invalidResponse("Authentication transaction is not owned by this client"));
    const result = await this.options.transport.request<AuthAdapterResponse>({ method: "POST", path: `/auth/transactions/${encodeURIComponent(input.transactionId)}/actions/${encodeURIComponent(input.action)}`,
      body: { transactionToken: token, values: input.values || {} }, noStore: true });
    if (this.transactionOwners.get(input.transactionId) !== token) return failure(invalidResponse("Authentication transaction was cancelled"));
    return result;
  }

  async finish(input: { transactionId: string; completionTicket: string }): Promise<AuthResult<{ user: AuthUser }>> {
    const token = this.transactionOwners.get(input.transactionId);
    if (!token || typeof input.completionTicket !== "string" || !input.completionTicket) return failure(invalidResponse("An owned transaction and completion ticket are required"));
    const result = await this.options.transport.request<UserResponse>({ method: "POST", path: `/auth/transactions/${encodeURIComponent(input.transactionId)}/complete`,
      body: { transactionToken: token, completionTicket: input.completionTicket }, noStore: true });
    if (result.error) return result as AuthResult<{ user: AuthUser }>;
    if (this.transactionOwners.get(input.transactionId) !== token) return failure(invalidResponse("Authentication transaction was cancelled"));
    this.transactionOwners.delete(input.transactionId);
    return this.verifyAfterSignIn();
  }

  async cancel(transactionId: string): Promise<AuthResult<{ cancelled: true }>> {
    const token = this.transactionOwners.get(transactionId);
    if (!token) return failure(invalidResponse("Authentication transaction is not owned by this client"));
    const result = await this.options.transport.request<{ cancelled: true }>({ method: "POST", path: `/auth/transactions/${encodeURIComponent(transactionId)}/cancel`, body: { transactionToken: token }, noStore: true });
    if (!result.error) this.transactionOwners.delete(transactionId);
    return result;
  }

  async getChallengeStatus(transactionId: string): Promise<AuthResult<AuthChallengeSchema>> {
    return this.options.transport.request<AuthChallengeSchema>({ method: "GET", path: `/auth/transactions/${encodeURIComponent(transactionId)}/status`, noStore: true });
  }

  async subscribeChallenge(transactionId: string, listener: AuthChallengeListener, options: { intervalMs?: number; timeoutMs?: number; onError?: (error: AuthError) => void } = {}): Promise<() => void> {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wake: (() => void) | undefined;
    const intervalMs = Math.max(250, options.intervalMs || 1000);
    const timeoutMs = Math.max(intervalMs, options.timeoutMs || 120000);
    const started = Date.now();
    const stop = () => { active = false; if (timer) clearTimeout(timer); wake?.(); this.challengeSubscriptions.delete(stop); };
    this.challengeSubscriptions.add(stop);
    const poll = async () => {
      try {
        while (active && Date.now() - started < timeoutMs) {
          const result = await this.getChallengeStatus(transactionId);
          if (!active) return;
          if (result.error) { options.onError?.(result.error); return; }
          listener(result.data);
          if (["confirmed", "expired", "rejected"].includes(result.data.status)) return;
          await new Promise<void>(resolve => { wake = resolve; timer = setTimeout(resolve, intervalMs); });
        }
        if (active) options.onError?.({ code: "challenge_timeout", message: "Authentication challenge timed out", status: null, retryable: true });
      } catch { if (active) options.onError?.(invalidResponse("Challenge status could not be read")); }
      finally { stop(); }
    };
    void poll();
    return stop;
  }

  async beginRedirect(input: { kind?: AuthMethod["kind"]; connectionKey?: string } = {}): Promise<AuthResult<{ authorizationUrl: string; transactionId: string }>> {
    const result = await this.begin(input);
    if (result.error) return result;
    if (result.data.mode !== "redirect" || !result.data.authorizationUrl) return failure(invalidResponse("Connection did not return a redirect"));
    return success({ authorizationUrl: result.data.authorizationUrl, transactionId: result.data.transactionId });
  }

  async signInWithPassword(input: PasswordSignInInput): Promise<AuthResult<{ user: AuthUser }>> {
    if (!["username", "email", "phone"].includes(input.identifier?.kind) || !input.identifier?.value || !input.password) {
      return failure(invalidResponse("An identifier and password are required"));
    }
    const method = await this.selectMethod(input.connectionKey ? undefined : "password", "form", input.connectionKey);
    if (method.error) return failure(method.error);
    const started = await this.beginConnection(method.data.connectionKey);
    if (started.error) return started;
    if (started.data.mode !== "form") return failure(invalidResponse("Connection does not accept a password"));
    const form = started.data.form || method.data.form;
    const identifierField = form?.fields.find(field => field.semantic === 'identifier');
    const passwordField = form?.fields.find(field => field.semantic === 'password');
    if (form && (!identifierField || !passwordField)) return failure(invalidResponse('Use generic form completion for this method'));
    const values = form ? { [identifierField!.id]: input.identifier.value, [passwordField!.id]: input.password } : {
      identifierKind: input.identifier.kind, identifier: input.identifier.value, password: input.password,
    };
    const completed = await this.complete({ transactionId: started.data.transactionId, values });
    if (completed.error) return completed as AuthResult<{ user: AuthUser }>;
    if (!completed.data.user) return failure(invalidResponse(completed.data.message || "Platform session was not established"));
    return success({ user: completed.data.user });
  }

  async register(input: RegistrationInput): Promise<AuthResult<{ user: AuthUser | null; verificationRequired?: boolean; message?: string }>> {
    if (!input.password || !(input.username || input.email || input.phone)) {
      return failure(invalidResponse("An identifier and password are required"));
    }
    const method = await this.selectMethod(input.connectionKey ? undefined : "password", "form", input.connectionKey);
    if (method.error) return failure(method.error);
    if (method.data.form) {
      const identifier = method.data.form.fields.find(field => field.semantic === "identifier");
      const password = method.data.form.fields.find(field => field.semantic === "password");
      if (!identifier || !password) return failure(invalidResponse("Use registerWithValues for this method"));
      return this.registerWithValues({ connectionKey: method.data.connectionKey, values: { [identifier.id]: input.email || input.username || input.phone, [password.id]: input.password } });
    }
    if (!method.data.credentialRequest) return failure(invalidResponse("Use registerWithValues for this method"));
    if (!method.data.credentialRequest.registrationEnabled) return failure({ code: "operation_unavailable", message: "Registration is disabled", status: null, retryable: false });
    const result = await this.options.transport.request<UserResponse>({
      method: "POST",
      path: `/auth/realms/${encodeURIComponent(this.options.realmKey)}/connections/${encodeURIComponent(method.data.connectionKey)}/register`,
      body: { username: input.username, email: input.email, phone: input.phone, password: input.password, nickname: input.nickname },
      noStore: true,
    });
    if (result.error) return result;
    return this.verifyAfterSignIn();
  }

  async registerWithValues(input: { connectionKey: string; values: Record<string, unknown> }): Promise<AuthResult<{ user: AuthUser | null; verificationRequired?: boolean; message?: string }>> {
    const started = await this.begin({ connectionKey: input.connectionKey, operation: "signUp" });
    if (started.error) return started as AuthResult<{ user: AuthUser | null; verificationRequired?: boolean; message?: string }>;
    return this.complete({ transactionId: started.data.transactionId, values: input.values });
  }

  async getPendingLink(): Promise<AuthResult<{ required: boolean }>> {
    return this.options.transport.request<{ required: boolean }>({ method: "GET", path: "/auth/links/pending", noStore: true });
  }

  async completePendingLink(): Promise<AuthResult<{ user: AuthUser }>> {
    const completed = await this.options.transport.request<{ linked: true; userId: string }>({
      method: "POST", path: "/auth/links/pending/complete", noStore: true,
    });
    if (completed.error) return failure(completed.error);
    const verified = await this.getUser();
    if (verified.error) return failure(verified.error);
    if (!verified.data.user) return failure(invalidResponse("Platform session was not established"));
    this.options.invalidation?.publish();
    return success({ user: verified.data.user });
  }

  async listIdentifiers(): Promise<AuthResult<AccountIdentifierSummary[]>> {
    return this.options.transport.request<AccountIdentifierSummary[]>({ method: "GET", path: "/auth/identifiers", noStore: true });
  }

  async beginIdentifierClaim(input: { kind: ContactIdentifierKind; value: string }): Promise<AuthResult<{ claimId: string; expiresInSeconds: number }>> {
    return this.options.transport.request({ method: "POST", path: "/auth/identifiers/claims", body: input, noStore: true });
  }

  async confirmIdentifierClaim(input: { claimId: string; code: string; replaceIdentifierId?: string }): Promise<AuthResult<{ kind: ContactIdentifierKind }>> {
    return this.options.transport.request({ method: "POST", path: `/auth/identifiers/claims/${encodeURIComponent(input.claimId)}/confirm`,
      body: { code: input.code, ...(input.replaceIdentifierId ? { replaceIdentifierId: input.replaceIdentifierId } : {}) }, noStore: true });
  }

  async unbindIdentifier(identifierId: string): Promise<AuthResult<{ unbound: true }>> {
    return this.options.transport.request({ method: "POST", path: `/auth/identifiers/${encodeURIComponent(identifierId)}/unbind`, noStore: true });
  }

  async openIdentifierDispute(input: { kind: ContactIdentifierKind; value: string }): Promise<AuthResult<{ submitted: true }>> {
    return this.options.transport.request({ method: "POST", path: "/auth/identifiers/disputes", body: input, noStore: true });
  }

  async getUser(): Promise<AuthResult<{ user: AuthUser | null }>> {
    if (this.verification?.revision === this.revision) return this.verification.promise;
    const running = this.verifySession();
    const flight = { revision: this.revision, promise: running };
    this.verification = flight;
    try { return await running; }
    finally { if (this.verification === flight) this.verification = null; }
  }

  /** Restore a session in this browser without changing its current page. */
  async restoreSession(): Promise<AuthResult<{ user: AuthUser | null }>> {
    if (!this.options.siteSession) return this.getUser();
    if (this.restoreFlight) return this.restoreFlight;
    const controller = new AbortController();
    this.restoreAbort = controller;
    const running = this.restoreAndVerify(controller.signal);
    this.restoreFlight = running;
    try { return await running; }
    finally {
      this.restoreFlight = null;
      this.restoreAbort = undefined;
    }
  }

  /** Start the platform's interactive site sign-in while preserving the local return path. */
  signInAtSite(returnTo: string): void {
    if (this.disposed || !this.options.siteSession) throw new Error("Site sign-in is unavailable");
    this.restoreAbort?.abort();
    this.options.siteSession.signIn(returnTo);
  }

  private async restoreAndVerify(signal: AbortSignal): Promise<AuthResult<{ user: AuthUser | null }>> {
    const revision = this.revision;
    const local = await this.getUser();
    if (local.error || local.data.user || this.revision !== revision || signal.aborted) return local;
    const restored = await this.options.siteSession!.restore(signal).catch(() => false);
    if (!restored || this.revision !== revision || signal.aborted) return local;
    this.revision += 1;
    const result = await this.getUser();
    if (result.data?.user) this.options.invalidation?.publish();
    return result;
  }

  async refreshSession(): Promise<AuthResult<{ user: AuthUser | null }>> {
    if (this.refreshFlight) return this.refreshFlight;
    const running = this.refreshAndVerify();
    this.refreshFlight = running;
    try { return await running; }
    finally { if (this.refreshFlight === running) this.refreshFlight = null; }
  }

  async signOut(): Promise<AuthResult<{ success: true }>> {
    this.revision += 1; // An older verification must not restore this session.
    this.restoreAbort?.abort();
    const result = await this.options.transport.request<null>({ method: "POST", path: "/auth/session/logout", noStore: true });
    if (result.error) {
      this.setUnavailable();
      return failure(result.error);
    }
    this.commit({ status: "anonymous", user: null, realmKey: this.options.realmKey }, "SIGNED_OUT");
    this.options.invalidation?.publish();
    return success({ success: true });
  }

  private async beginConnection(connectionKey: string, operation?: "signIn" | "signUp" | "resetPassword", realmKey?: string): Promise<AuthResult<BeginResponse>> {
    if (this.disposed) return failure(invalidResponse("Auth client has been disposed"));
    const result = await this.options.transport.request<BeginResponse>({ method: "POST", path: `/auth/realms/${encodeURIComponent(realmKey || this.options.realmKey)}/begin`,
      body: { connectionKey, ...(operation ? { operation } : {}),
        ...(!realmKey && this.options.applicationKey ? { applicationKey: this.options.applicationKey } : {}),
      }, noStore: true });
    if (this.disposed) {
      if (!result.error && result.data?.transactionToken) await this.options.transport.request({ method: "POST", path: `/auth/transactions/${encodeURIComponent(result.data.transactionId)}/cancel`, body: { transactionToken: result.data.transactionToken }, noStore: true });
      return failure(invalidResponse("Auth client has been disposed"));
    }
    if (!result.error && typeof result.data?.transactionToken === "string") this.transactionOwners.set(result.data.transactionId, result.data.transactionToken);
    return result;
  }

  private async selectMethod(kind: AuthMethod["kind"] | undefined, mode: AuthMethod["mode"] | undefined, connectionKey?: string): Promise<AuthResult<AuthMethod>> {
    const config = this.config ? success(this.config) : await this.getConfig();
    if (config.error) return failure(config.error);
    const methods = config.data.methods.filter((method) => (kind === undefined || method.kind === kind) && (mode === undefined || method.mode === mode))
      .sort((a, b) => a.displayOrder - b.displayOrder || a.connectionKey.localeCompare(b.connectionKey));
    const selected = connectionKey ? methods.find((method) => method.connectionKey === connectionKey)
      : methods.find(method => method.connectionKey === config.data.defaultConnectionKey) || methods[0];
    return selected ? success(selected) : failure({
      code: "method_unavailable", message: connectionKey ? "Requested sign-in method is unavailable" : `No ${kind || mode} sign-in method is available`,
      status: null, retryable: false,
    });
  }

  private async verifyAfterSignIn(): Promise<AuthResult<{ user: AuthUser }>> {
    this.revision += 1;
    // Notify before state callbacks can retire this instance and close its channel.
    this.options.invalidation?.publish();
    const prior = this.state.status;
    const verified = await this.getUser();
    if (verified.error) return verified;
    if (!verified.data.user) return failure(invalidResponse("Platform session was not established"));
    if (prior === "initializing") this.emit("SIGNED_IN");
    return success({ user: verified.data.user });
  }

  private async verifySession(): Promise<AuthResult<{ user: AuthUser | null }>> {
    const expectedRevision = this.revision;
    const result = await this.options.transport.request<SessionResponse>({ method: "GET", path: "/auth/session", noStore: true });
    if (result.error) {
      if (this.revision === expectedRevision) this.setUnavailable();
      return failure(result.error);
    }
    const session = result.data;
    if (!session || typeof session.authenticated !== "boolean") {
      const error = invalidResponse("Auth session response is invalid");
      if (this.revision === expectedRevision) this.setUnavailable();
      return failure(error);
    }
    const user = session.authenticated && session.realmKey === this.options.realmKey ? session.user : null;
    if (session.authenticated && session.realmKey === this.options.realmKey && (!user || typeof user.userId !== 'string' || !user.userId)) {
      const error = invalidResponse("Authenticated session has no user");
      if (this.revision === expectedRevision) this.setUnavailable();
      return failure(error);
    }
    if (this.revision !== expectedRevision) return success({ user: null });
    if (this.revision === expectedRevision) {
      const next: AuthState = { status: user ? "authenticated" : "anonymous", user, realmKey: user ? session.realmKey : this.options.realmKey };
      const event = stateEvent(this.state, next);
      this.commit(next, event);
    }
    return success({ user });
  }

  private async refreshAndVerify(): Promise<AuthResult<{ user: AuthUser | null }>> {
    const rotated = await this.options.transport.request<null>({ method: "POST", path: "/auth/session/refresh", noStore: true });
    if (rotated.error) {
      if (rotated.error.status === 401) return this.getUser();
      this.setUnavailable();
      return failure(rotated.error);
    }
    this.revision += 1;
    if (!this.disposed) this.options.invalidation?.publish();
    const verified = await this.getUser();
    if (!verified.error && verified.data.user) {
      this.emit("SESSION_REFRESHED");
    }
    return verified;
  }

  private setUnavailable(): void {
    const previous = this.state;
    this.commit({ status: "unavailable", user: previous.user, realmKey: previous.realmKey }, previous.status === "initializing" ? "INITIALIZED" : "USER_UPDATED");
  }

  private commit(next: AuthState, event: AuthEvent | null): void {
    if (this.disposed) return;
    const frozen = freezeState(next);
    const changed = frozen.status !== this.state.status || JSON.stringify(frozen.user) !== JSON.stringify(this.state.user) || frozen.realmKey !== this.state.realmKey;
    this.state = frozen;
    if (event && (changed || event === "SIGNED_OUT")) this.emit(event);
  }

  private emit(event: AuthEvent): void {
    for (const listener of [...this.listeners]) this.callListener(listener, event);
  }

  private callListener(listener: AuthStateListener, event: AuthEvent): void {
    try { listener(event, this.state); } catch { /* A consumer callback cannot break session verification. */ }
  }
}

export function createAuthClient(options: AuthClientOptions): AuthClient { return new AuthClient(options); }

function freezeState(state: AuthState): Readonly<AuthState> {
  return Object.freeze({ ...state, user: state.user ? Object.freeze({ ...state.user }) : null });
}

function stateEvent(previous: Readonly<AuthState>, next: AuthState): AuthEvent | null {
  if (previous.status === "initializing") return "INITIALIZED";
  if (previous.status !== "authenticated" && next.status === "authenticated") return "SIGNED_IN";
  if (previous.status === "authenticated" && next.status === "anonymous") return "SIGNED_OUT";
  if (previous.status !== next.status || JSON.stringify(previous.user) !== JSON.stringify(next.user)) return "USER_UPDATED";
  return null;
}

export interface FetchTransportOptions {
  apiBaseUrl: string;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
  timeoutMs?: number;
}

export function createFetchTransport(options: FetchTransportOptions): AuthHttpTransport {
  const baseUrl = options.apiBaseUrl.replace(/\/$/, "");
  const headers = { ...(options.headers || {}) };
  return {
    async request<T>(request: AuthHttpRequest): Promise<AuthResult<T>> {
      let response: Response;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
      try {
        const fetcher = options.fetch ?? globalThis.fetch;
        response = await fetcher(`${baseUrl}${request.path}`, {
          method: request.method,
          headers: { ...headers, ...(request.body ? { "Content-Type": "application/json" } : {}) },
          body: request.body ? JSON.stringify(request.body) : undefined,
          credentials: options.credentials,
          cache: request.noStore ? "no-store" : undefined,
          signal: controller.signal,
        });
      } catch {
        return failure({ code: "network_error", message: "Auth service is unavailable", status: null, retryable: true });
      } finally {
        clearTimeout(timer);
      }
      const envelope = await response.json().catch(() => null) as ApiEnvelope<T> & ApiErrorBody | null;
      if (!response.ok || !envelope || envelope.code !== 200) {
        const status = !response.ok ? response.status : typeof envelope?.code === "number" ? envelope.code : response.status;
        const providerCode = typeof envelope?.code === "string" ? envelope.code : null;
        return failure({
          code: providerCode || (status >= 500 ? "service_error" : status === 401 ? "unauthorized" : "request_failed"),
          message: typeof envelope?.message === "string" ? envelope.message : typeof envelope?.msg === "string" ? envelope.msg : "Auth request failed",
          ...(typeof envelope?.messageLocale === "string" && { messageLocale: envelope.messageLocale }),
          status,
          retryable: status >= 500 || status === 429,
        });
      }
      return success(envelope.data);
    },
  };
}
