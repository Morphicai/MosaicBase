import { AuthClient, createAuthClient, createFetchTransport } from "./client";
import { AuthClientOptions, AuthInvalidationChannel, AuthPublicConfig, AuthState } from "./types";

export interface BrowserAuthClientOptions {
  apiBaseUrl: string;
  realmKey: string;
  fetch?: typeof fetch;
  initialState?: AuthState;
  initialConfig?: AuthPublicConfig;
}

/** Browser globals are touched only when this explicit adapter is called. */
export function createBrowserAuthClient(options: BrowserAuthClientOptions): AuthClient {
  if (typeof window === "undefined") throw new Error("createBrowserAuthClient requires a browser");
  const invalidation = createBrowserInvalidation(options.realmKey);
  const clientOptions: AuthClientOptions = {
    realmKey: options.realmKey,
    transport: createFetchTransport({ apiBaseUrl: options.apiBaseUrl, fetch: options.fetch, credentials: "include" }),
    initialState: options.initialState,
    initialConfig: options.initialConfig,
    invalidation,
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

function createBrowserInvalidation(realmKey: string): AuthInvalidationChannel {
  const key = `optimus:auth:invalidated:${realmKey}`;
  const listeners = new Set<() => void>();
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(key);
    channel.onmessage = () => { for (const listener of listeners) listener(); };
    return {
      publish: () => channel.postMessage({ invalidated: true }),
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      close: () => { listeners.clear(); channel.close(); },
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
