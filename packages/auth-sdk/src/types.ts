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
}

export type AuthResult<T> = { data: T; error: null } | { data: null; error: AuthError };

export interface PasswordPolicy {
  identifierKinds: IdentifierKind[];
  password: { minimumLength: number; maximumLength: number };
  registrationEnabled: boolean;
  recoveryEnabled: boolean;
  requireVerifiedIdentifier: boolean;
}

export interface AuthMethod {
  connectionKey: string;
  kind: string;
  slug: string;
  name: string;
  icon: string;
  interaction: "redirect" | "credential-request" | "challenge";
  displayOrder: number;
  credentialRequest?: PasswordPolicy;
}

export interface AuthPublicConfig {
  realmKey: string;
  name: string;
  version: string;
  methods: AuthMethod[];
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
  transport: AuthHttpTransport;
  initialState?: AuthState;
  initialConfig?: AuthPublicConfig;
  invalidation?: AuthInvalidationChannel;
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
