"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { AuthClient, AuthError, AuthPublicConfig, AuthState } from "@mosaic-base/auth-sdk";

import type { LoginUiRegistry } from "./login-ui-registry";

export interface AuthProviderProps {
  loginUi?: LoginUiRegistry;
  children: ReactNode;
  client: AuthClient | null;
  realmKey: string;
  initialState?: AuthState;
  initialConfig?: AuthPublicConfig;
}

export interface AuthContextValue {
  loginUi?: LoginUiRegistry;
  client: AuthClient | null;
  state: Readonly<AuthState>;
  config: AuthPublicConfig | null;
  configError: AuthError | null;
  loadingConfig: boolean;
  reloadConfig(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children, client, loginUi, realmKey, initialState, initialConfig }: AuthProviderProps) {
  const active = useRef(0);
  const [boundClient, setBoundClient] = useState(client);
  const [state, setState] = useState<Readonly<AuthState>>(() => client?.getState() ?? initialState ?? { status: "initializing", user: null, realmKey });
  const [config, setConfig] = useState<AuthPublicConfig | null>(() => client?.getInitialConfig() ?? initialConfig ?? null);
  const [configError, setConfigError] = useState<AuthError | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(!initialConfig);

  useEffect(() => {
    const generation = ++active.current;
    if (!client) {
      // SSR may project a verified user; do not keep private UI after browser ownership starts without a client.
      if (boundClient || initialState?.status === 'authenticated') setState({ status: 'initializing', user: null, realmKey });
      if (boundClient) {
        setConfig(null); setConfigError(null); setBoundClient(null);
      }
      return;
    }
    const instance = client;
    if (boundClient !== client) {
      setBoundClient(client); setConfig(instance.getInitialConfig()); setConfigError(null);
      setLoadingConfig(!instance.getInitialConfig());
    }
    const unsubscribe = instance.onAuthStateChange((_event, next) => { if (active.current === generation) setState(next); });
    void instance.getConfig().then((result) => {
      if (active.current !== generation) return;
      setLoadingConfig(false);
      if (result.error) { setConfigError(result.error); setConfig(null); }
      else { setConfig(result.data); setConfigError(null); }
    });
    void instance.getUser();
    return () => { active.current++; unsubscribe(); };
  }, [client, realmKey]);

  const reloadConfig = async () => {
    if (!client) return;
    const generation = active.current;
    setLoadingConfig(true);
    const result = await client.getConfig();
    if (active.current !== generation) return;
    setLoadingConfig(false);
    if (result.error) { setConfigError(result.error); setConfig(null); }
    else { setConfig(result.data); setConfigError(null); }
  };

  const matched = boundClient === client;
  const value: AuthContextValue = { client, loginUi,
    state: matched ? state : { status: 'initializing', user: null, realmKey },
    config: matched ? config : null, configError: matched ? configError : null,
    loadingConfig: matched ? loadingConfig : true, reloadConfig };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}
