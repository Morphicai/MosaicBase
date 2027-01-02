export type AuthLoginMode = "form" | "redirect" | "custom-ui";
export interface AuthCustomUiDescriptor {
  componentKey: string;
  mfCapability?: string;
  mfExpose?: string;
}
export interface AuthAdapterResponse { data: Record<string, unknown>; form?: AuthFormSchema; challenge?: AuthChallengeSchema; completionTicket?: string; }
export type AuthStatus = "initializing" | "authenticated" | "anonymous" | "unavailable";
export type AuthEvent = "INITIALIZED" | "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED" | "SESSION_REFRESHED";
export type IdentifierKind = "username" | "email" | "phone";
export type ContactIdentifierKind = "email" | "phone";

export interface AccountIdentifierSummary {
  id: string;
  kind: IdentifierKind;
  maskedValue: string | null;
}

export interface AuthUser {
  /** Stable platform UUID; independent of provider account IDs. */
  userId: string;
  username?: string | null;
  nickname?: string | null;
  avatar?: string | null;
  email?: string | null;
  emailSource?: "platform" | "provider" | null;
  emailVerified?: boolean | null;
  phone?: string | null;
  phoneSource?: "platform" | "provider" | null;
  phoneVerified?: boolean | null;
  status?: string;
  createdAt?: string;
}

export interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  realmKey: string | null;
}

export interface AuthError {
  code: string;
  message: string;
  status: number | null;
  retryable: boolean;
  messageLocale?: string;
}

export type AuthResult<T> = { data: T; error: null } | { data: null; error: AuthError };

export interface PasswordPolicy {
  identifierKinds: IdentifierKind[];
  password: { minimumLength: number; maximumLength: number };
  registrationEnabled: boolean;
  recoveryEnabled: boolean;
  requireVerifiedIdentifier: boolean;
}

export type AuthFormFieldType = "text" | "password" | "number" | "select" | "checkbox" | "otp" | "captcha" | "qrcode" | "device-approval" | "custom";
export interface AuthFormField { id: string; type: AuthFormFieldType; label: string; required?: boolean; secret?: boolean; inputMode?: string; semantic?: string; placeholder?: string; help?: string; options?: Array<{ value: string; label: string }>; validation?: Record<string, unknown>; renderer?: string; readOnly?: boolean }
export interface AuthFormSchema { version: 1; fields: AuthFormField[]; operations?: Array<"signIn" | "signUp" | "resetPassword">; submitLabel?: string; actions?: Array<{ key: string; label: string; fieldIds?: string[]; availableAt?: string }>; notice?: { kind: "info" | "error"; message: string } }
export interface AuthChallengeSchema { kind: string; challengeId: string; status: "pending" | "scanned" | "confirming" | "confirmed" | "expired" | "rejected"; expiresAt: string; form?: AuthFormSchema; payload?: string; polling?: { intervalMs: number; timeoutMs: number } }

export interface AuthMethod {
  connectionKey: string;
  kind: string;
  slug: string;
  name: string;
  nameLocale?: string;
  icon: string;
  /** Public login-method image; UI resolves themes and loading fallback. */
  logo?: { url: string; darkUrl?: string };
  mode: AuthLoginMode;
  ui?: AuthCustomUiDescriptor;
  displayOrder: number;
  form?: AuthFormSchema;
  challenge?: AuthChallengeSchema;
  credentialRequest?: PasswordPolicy;
}

export interface AuthPublicConfig {
  realmKey: string;
  name: string;
  version: string;
  /** Preferred published path; absent/null means no preference. */
  defaultConnectionKey?: string | null;
  methods: AuthMethod[];
}

/**
 * 标识符优先登录发现:按邮箱域名路由到企业身份源。
 * mode=default 表示走该入口现有登录方式;sso 应答只含路由所需的展示字段,
 * 绝不包含账号存在性信号。
 */
export interface AuthLoginDiscovery {
  mode: "default" | "sso";
  realmKey?: string;
  connectionKey?: string;
  displayName?: string;
  enforced?: boolean;
}

export interface AuthHttpRequest {
  method: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
  noStore?: boolean;
}

export interface AuthHttpTransport {
  request<T>(request: AuthHttpRequest): Promise<AuthResult<T>>;
}

export interface AuthInvalidationChannel {
  publish(): void;
  subscribe(listener: () => void): () => void;
  close?(): void;
}

export interface AuthClientOptions {
  realmKey: string;
  applicationKey?: string;
  transport: AuthHttpTransport;
  initialState?: AuthState;
  initialConfig?: AuthPublicConfig;
  invalidation?: AuthInvalidationChannel;
  siteSession?: {
    restore(signal: AbortSignal): Promise<boolean>;
    signIn(returnTo: string): void;
  };
}

export interface PasswordSignInInput {
  connectionKey?: string;
  identifier: { kind: IdentifierKind; value: string };
  password: string;
}

export interface RegistrationInput {
  connectionKey?: string;
  username?: string;
  email?: string;
  phone?: string;
  password: string;
  nickname?: string;
}

export type AuthStateListener = (event: AuthEvent, state: Readonly<AuthState>) => void;
export type AuthChallengeListener = (challenge: AuthChallengeSchema) => void;
