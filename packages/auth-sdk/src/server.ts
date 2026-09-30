import { createAuthClient, createFetchTransport } from "./client";
import { AuthPublicConfig, AuthResult, AuthUser } from "./types";

export interface ServerAuthClientOptions {
  apiBaseUrl: string;
  realmKey: string;
  requestHeaders: Headers | Record<string, string | undefined>;
  fetch?: typeof fetch;
}

export interface ServerAuthClient {
  getConfig(): Promise<AuthResult<AuthPublicConfig>>;
  getUser(): Promise<AuthResult<{ user: AuthUser | null }>>;
}

/** New instance per HTTP request. Only its Cookie crosses into the platform request. */
export function createServerAuthClient(options: ServerAuthClientOptions): ServerAuthClient {
  const cookie = readCookie(options.requestHeaders);
  const client = createAuthClient({
    realmKey: options.realmKey,
    transport: createFetchTransport({
      apiBaseUrl: options.apiBaseUrl,
      fetch: options.fetch,
      headers: cookie ? { Cookie: cookie } : {},
    }),
  });
  return {
    getConfig: () => client.getConfig(),
    getUser: () => client.getUser(),
  };
}

function readCookie(headers: ServerAuthClientOptions["requestHeaders"]): string | null {
  if (typeof Headers !== "undefined" && headers instanceof Headers) return headers.get("cookie");
  for (const [key, value] of Object.entries(headers as Record<string, string | undefined>)) {
    if (key.toLowerCase() === "cookie") return value || null;
  }
  return null;
}
