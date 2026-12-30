import type { AuthClient } from "./client";
import type { ServerAuthClient } from "./server";

declare module "@mosaic-base/shell/contracts" {
  interface SdkRegistry {
    "mosaic.auth": AuthClient | ServerAuthClient;
  }
}

export { AuthClient, createAuthClient, createFetchTransport } from "./client";
export { createBrowserAuthClient } from "./browser";
export { createServerAuthClient } from "./server";
export type { BrowserAuthClientOptions } from "./browser";
export type { ServerAuthClient, ServerAuthClientOptions } from "./server";
export type { AuthFactoryOptions } from './federation/options';
export type { createAuthShellHost, AuthShellHostOptions } from './federation/session-host';
export type { renewServerSession, SessionHandoff } from './server-session';
export type {
  AuthLoginMode, AuthCustomUiDescriptor, AuthAdapterResponse,
  AuthClientOptions, AuthError, AuthEvent, AuthHttpRequest, AuthHttpTransport,
  AuthInvalidationChannel, AuthLoginDiscovery, AuthMethod, AuthPublicConfig, AuthResult, AuthState,
  AuthStateListener, AuthStatus, AuthUser, AccountIdentifierSummary, ContactIdentifierKind, IdentifierKind, PasswordPolicy,
  PasswordSignInInput, RegistrationInput, AuthFormSchema, AuthFormField, AuthChallengeSchema, AuthChallengeListener,
} from "./types";
