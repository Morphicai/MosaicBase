import { createAuthClient, createFetchTransport } from "./client";
import { AuthHttpTransport, AuthPublicConfig, AuthResult, AuthUser } from "./types";

export type ServerAuthClientOptions = {
  realmKey: string;
} & ({ transport: AuthHttpTransport } | {
  apiBaseUrl: string;
  requestHeaders: Headers | Record<string, string | undefined>;
  fetch?: typeof fetch;
});

export interface ServerAuthClient {
  getConfig(locale?: string): Promise<AuthResult<AuthPublicConfig>>;
  getUser(): Promise<AuthResult<{ user: AuthUser | null }>>;
  dispose(): void;
}

/** New instance per HTTP request. Only its Cookie crosses into the platform request. */
export function createServerAuthClient(options: ServerAuthClientOptions): ServerAuthClient {
  const cookie = "requestHeaders" in options ? readCookie(options.requestHeaders) : null;
  const client = createAuthClient({
    realmKey: options.realmKey,
    transport: "transport" in options ? options.transport : createFetchTransport({
      apiBaseUrl: options.apiBaseUrl,
      fetch: options.fetch,
      headers: cookie ? { Cookie: cookie } : {},
    }),
  });
  return {
    getConfig: locale => client.getConfig(locale),
    getUser: () => client.getUser(),
    dispose: () => client.dispose(),
  };
}

function readCookie(headers: Headers | Record<string, string | undefined>): string | null {
  if (typeof Headers !== "undefined" && headers instanceof Headers) return headers.get("cookie");
  for (const [key, value] of Object.entries(headers as Record<string, string | undefined>)) {
    if (key.toLowerCase() === "cookie") return value || null;
  }
  return null;
}
