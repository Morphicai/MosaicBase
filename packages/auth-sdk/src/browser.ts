import { AuthClient, createAuthClient, createFetchTransport } from "./client";
import { AuthClientOptions, AuthHttpTransport, AuthInvalidationChannel, AuthPublicConfig, AuthState } from "./types";

export type BrowserAuthClientOptions = {
  realmKey: string;
  applicationKey?: string;
  initialState?: AuthState;
  initialConfig?: AuthPublicConfig;
} & ({ transport: AuthHttpTransport } | { apiBaseUrl: string; fetch?: typeof fetch });

/** Browser globals are touched only when this explicit adapter is called. */
export function createBrowserAuthClient(options: BrowserAuthClientOptions): AuthClient {
  if (typeof window === "undefined") throw new Error("createBrowserAuthClient requires a browser");
  const invalidation = createBrowserInvalidation(options.realmKey);
  const clientOptions: AuthClientOptions = {
    realmKey: options.realmKey,
    applicationKey: options.applicationKey,
    transport: "transport" in options ? options.transport : createFetchTransport({ apiBaseUrl: options.apiBaseUrl, fetch: options.fetch, credentials: "include" }),
    initialState: options.initialState,
    initialConfig: options.initialConfig,
    invalidation,
    siteSession: browserSiteSession(),
  };
  const client = createAuthClient(clientOptions);
  const check = () => { void client.getUser(); };
  const visible = () => { if (document.visibilityState === "visible") check(); };
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", visible);
  const dispose = client.dispose.bind(client);
  client.dispose = () => {
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", visible);
    dispose();
  };
  return client;
}

function browserSiteSession(): NonNullable<AuthClientOptions["siteSession"]> {
  const path = "/api/auth/session/restore";
  return {
    async restore(signal) {
      const timeout = new AbortController();
      const abort = () => timeout.abort();
      if (signal.aborted) return false;
      signal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(abort, 3000);
      try {
        const init: RequestInit = { method: "POST", cache: "no-store", redirect: "error", signal: timeout.signal };
        const start = await fetch(path, { ...init, credentials: "same-origin" });
        if (!start.ok || start.status === 204) return false;
        const { data } = await start.json();
        if (typeof data?.flow !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(data.flow) || typeof data.center !== "string") return false;
        const center = new URL(data.center);
        if (center.protocol !== "https:" || center.origin !== data.center || center.origin === location.origin) return false;
        const headers = { "x-mosaic-site-restore": data.flow };
        const approved = await fetch(new URL("/api/site-oidc/restore", center), {
          ...init, mode: "cors", credentials: "include", headers,
        });
        if (approved.status !== 204) return false;
        const complete = await fetch(path, { ...init, credentials: "same-origin", headers });
        return complete.status === 204;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
    },
    signIn(returnTo) {
      if (!returnTo.startsWith("/") || returnTo.startsWith("//") || /[\\\x00-\x1f]/.test(returnTo))
        throw new Error("Invalid site sign-in return path");
      const local = new URL(returnTo, location.origin);
      const query = new URLSearchParams();
      for (const key of ["app", "product", "page", "lang", "paddleCheckout"]) {
        const [value, ...duplicates] = local.searchParams.getAll(key);
        if (value && !duplicates.length && /^[\w-]{1,128}$/.test(value)) query.set(key, value);
      }
      const hash = /^#[\w-]{1,96}$/.test(local.hash) ? local.hash : "";
      const search = query.toString();
      location.assign("/auth/site/login?" + new URLSearchParams({
        returnTo: local.pathname + (search ? "?" + search : "") + hash,
      }));
    },
  };
}

function createBrowserInvalidation(realmKey: string): AuthInvalidationChannel {
  const key = `mosaic:auth:invalidated:${realmKey}`;
  let closed = false;
  const listeners = new Set<() => void>();
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(key);
    channel.onmessage = () => { for (const listener of listeners) listener(); };
    return {
      publish: () => { if (!closed) channel.postMessage({ invalidated: true }); },
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      close: () => { closed = true; listeners.clear(); channel.close(); },
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === key) for (const listener of listeners) listener();
  };
  window.addEventListener("storage", onStorage);
  return {
    publish: () => {
      try { window.localStorage.setItem(key, `${Date.now()}:${Math.random()}`); } catch { /* Cross-tab sync is best effort. */ }
    },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    close: () => { listeners.clear(); window.removeEventListener("storage", onStorage); },
  };
}
