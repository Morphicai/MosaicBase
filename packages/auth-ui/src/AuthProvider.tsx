"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createBrowserAuthClient } from "@mosaic-base/auth-sdk";
import type { AuthClient, AuthError, AuthPublicConfig, AuthState } from "@mosaic-base/auth-sdk";

import type { LoginUiRegistry } from "./login-ui-registry";

export interface AuthProviderProps {
  loginUi?: LoginUiRegistry;
  children: ReactNode;
  client?: AuthClient;
  apiBaseUrl?: string;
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

export function AuthProvider({ children, client, loginUi, apiBaseUrl = "/api", realmKey, initialState, initialConfig }: AuthProviderProps) {
  const [activeClient, setActiveClient] = useState<AuthClient | null>(client ?? null);
  const [state, setState] = useState<Readonly<AuthState>>(initialState ?? { status: "initializing", user: null, realmKey });
  const [config, setConfig] = useState<AuthPublicConfig | null>(initialConfig ?? null);
  const [configError, setConfigError] = useState<AuthError | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(!initialConfig);

  useEffect(() => {
    const instance = client ?? createBrowserAuthClient({ apiBaseUrl, realmKey, initialState, initialConfig });
    let active = true;
    setActiveClient(instance);
    const unsubscribe = instance.onAuthStateChange((_event, next) => { if (active) setState(next); });
    void instance.getConfig().then((result) => {
      if (!active) return;
      setLoadingConfig(false);
      if (result.error) { setConfigError(result.error); setConfig(null); }
      else { setConfig(result.data); setConfigError(null); }
    });
    void instance.getUser();
    return () => { active = false; unsubscribe(); if (!client) instance.dispose(); };
  }, [client, apiBaseUrl, realmKey]);

  const reloadConfig = async () => {
    if (!activeClient) return;
    setLoadingConfig(true);
    const result = await activeClient.getConfig();
    setLoadingConfig(false);
    if (result.error) { setConfigError(result.error); setConfig(null); }
    else { setConfig(result.data); setConfigError(null); }
  };

  const value: AuthContextValue = { client: activeClient, loginUi, state, config, configError, loadingConfig, reloadConfig };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}
