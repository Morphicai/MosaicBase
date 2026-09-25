import { ArticleSDK } from "./business/ArticleSDK";
import { CollectionSDK } from "./business/CollectionSDK";
import { DynamicContentSDK } from "./business/DynamicContentSDK";
import { I18nSDK } from "./business/I18nSDK";
import { BaseHttpService, HttpConfig } from "./http/BaseHttpService";
import { ClientUserInfo, UserSessionService } from "./http/UserSessionService";
import { StorageService } from "./storage/StorageService";

export type AuthStatus = "unknown" | "authenticated" | "anonymous";
export interface AuthState { status: AuthStatus; user: ClientUserInfo | null; }
export interface AuthBeginResult {
  transactionId: string;
  expiresAt: string | Date;
  kind: "redirect" | "challenge" | "credential-request";
  authorizationUrl?: string;
  challenge?: Record<string, unknown>;
}
export interface OptimusClientOptions {
  apiBaseUrl?: string;
  appId?: string;
  realmKey?: string;
  timeout?: number;
  http?: BaseHttpService;
}
interface ApiEnvelope<T> { code: number; msg?: string; data: T; }
type AuthListener = (state: AuthState) => void;

/** Framework-neutral explicit client. Platform sessions remain in httpOnly cookies, never SDK storage. */
export class OptimusClient {
  readonly http: BaseHttpService;
  readonly localStorage: StorageService;
  readonly sessionStorage: StorageService;
  readonly article: ArticleSDK;
  readonly dynamicContent: DynamicContentSDK;
  readonly collection: CollectionSDK;
  readonly i18n: I18nSDK;
  readonly auth: {
    begin: (connectionKey?: string) => Promise<AuthBeginResult>;
    complete: (transactionId: string, input: Record<string, unknown>) => Promise<ClientUserInfo>;
    me: () => Promise<ClientUserInfo | null>;
    logout: () => Promise<void>;
    getState: () => AuthState;
    onStateChange: (listener: AuthListener) => () => void;
  };
  private readonly realmKey: string;
  private readonly session: UserSessionService;
  private state: AuthState;
  private readonly listeners = new Set<AuthListener>();

  constructor(options: OptimusClientOptions = {}) {
    this.realmKey = options.realmKey || options.appId || "default-client";
    this.http = options.http || new BaseHttpService({ baseURL: options.apiBaseUrl || "/api", timeout: options.timeout, withCredentials: true } as HttpConfig);
    const prefix = `optimus:${options.appId || this.realmKey}:`;
    this.localStorage = new StorageService({ prefix: `${prefix}local:` });
    this.sessionStorage = new StorageService({ prefix: `${prefix}session:` });
    this.session = new UserSessionService(`${prefix}client-user`);
    this.state = { status: "unknown", user: this.session.getUser() };
    this.article = new ArticleSDK(this.http);
    this.dynamicContent = new DynamicContentSDK(this.http);
    this.collection = new CollectionSDK(this.http);
    this.i18n = new I18nSDK(this.http);
    this.auth = {
      begin: (connectionKey?: string) => this.begin(connectionKey),
      complete: (transactionId, input) => this.complete(transactionId, input),
      me: () => this.me(),
      logout: () => this.logout(),
      getState: () => ({ ...this.state }),
      onStateChange: (listener) => this.subscribe(listener),
    };
  }

  private async begin(connectionKey?: string): Promise<AuthBeginResult> {
    const response = await this.http.post<ApiEnvelope<AuthBeginResult>>(`/auth/realms/${encodeURIComponent(this.realmKey)}/begin`, connectionKey ? { connectionKey } : {});
    if (response?.code !== 200 || !response.data) throw new Error(response?.msg || "Unable to begin authentication");
    return response.data;
  }
  private async complete(transactionId: string, input: Record<string, unknown>): Promise<ClientUserInfo> {
    const response = await this.http.post<ApiEnvelope<{ user: ClientUserInfo }>>(`/auth/transactions/${encodeURIComponent(transactionId)}/complete`, input);
    if (response?.code !== 200 || !response.data?.user) throw new Error(response?.msg || "Unable to complete authentication");
    this.setState({ status: "authenticated", user: response.data.user });
    return response.data.user;
  }
  private async me(): Promise<ClientUserInfo | null> {
    try {
      const response = await this.http.get<ApiEnvelope<ClientUserInfo>>("/client-user/me", { skipDedup: true });
      if (response?.code === 200 && response.data) { this.setState({ status: "authenticated", user: response.data }); return response.data; }
    } catch { /* Host application chooses its own unauthenticated route. */ }
    this.setState({ status: "anonymous", user: null });
    return null;
  }
  private async logout(): Promise<void> {
    try { await this.http.post("/client-user/logout"); } catch { /* Clear stale UI state anyway. */ }
    this.setState({ status: "anonymous", user: null });
  }
  private setState(next: AuthState): void {
    this.state = next;
    if (next.user) this.session.setUser(next.user); else this.session.clearUser();
    this.listeners.forEach((listener) => listener({ ...next }));
  }
  private subscribe(listener: AuthListener): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
}

export function createOptimusClient(options: OptimusClientOptions = {}): OptimusClient { return new OptimusClient(options); }
/** Compatibility constructor; it does not create a module singleton or redirect routes. */
export class OptimusClientSDK extends OptimusClient {}
export * from "./http";
export * from "./storage";
export * from "./business";
export * from "./bridges";
