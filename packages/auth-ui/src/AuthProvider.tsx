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
  locale?: string;
  /** Preserve a server-verified projection only during the host's first browser verification. */
  preserveInitialState?: boolean;
  /** Hosts which attach only a verified client can skip an extra session read. */
  verifyOnAttach?: boolean;
}

export interface AuthContextValue {
  locale?: string;
  loginUi?: LoginUiRegistry;
  client: AuthClient | null;
  state: Readonly<AuthState>;
  config: AuthPublicConfig | null;
  configError: AuthError | null;
  loadingConfig: boolean;
  reloadConfig(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children, client, loginUi, realmKey, initialState, initialConfig, locale, preserveInitialState, verifyOnAttach = true }: AuthProviderProps) {
  const active = useRef(0);
  const configRequest = useRef(0);
  const requestedLocale = useRef(locale);
  const [boundClient, setBoundClient] = useState(client);
  const [state, setState] = useState<Readonly<AuthState>>(() => client?.getState() ?? initialState ?? { status: "initializing", user: null, realmKey });
  const [config, setConfig] = useState<AuthPublicConfig | null>(() => client?.getInitialConfig() ?? initialConfig ?? null);
  const [configError, setConfigError] = useState<AuthError | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(!initialConfig);

  useEffect(() => {
    const generation = ++active.current;
    if (!client) {
      // Hosts keep the projection only while first verification is pending. Once ownership changes, retire it.
      if (boundClient || (!preserveInitialState && initialState?.status === 'authenticated')) setState({ status: 'initializing', user: null, realmKey });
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
    requestedLocale.current = locale;
    const revision = ++configRequest.current;
    void instance.getConfig(locale).then((result) => {
      if (active.current !== generation || configRequest.current !== revision) return;
      setLoadingConfig(false);
      if (result.error) { setConfigError(result.error); setConfig(null); }
      else { setConfig(result.data); setConfigError(null); }
    });
    if (verifyOnAttach) void instance.getUser();
    return () => { active.current++; unsubscribe(); };
  }, [client, realmKey, preserveInitialState, verifyOnAttach]);

  useEffect(() => {
    if (!client || requestedLocale.current === locale) return;
    requestedLocale.current = locale;
    const generation = active.current;
    const revision = ++configRequest.current;
    void client.getConfig(locale).then(result => {
      if (active.current !== generation || configRequest.current !== revision) return;
      setLoadingConfig(false);
      if (!result.error) { setConfig(result.data); setConfigError(null); }
      else setConfigError(previous => config ? previous : result.error);
    });
  }, [client, locale, config]);

  const reloadConfig = async () => {
    if (!client) return;
    const generation = active.current;
    const revision = ++configRequest.current;
    setLoadingConfig(true);
    const result = await client.getConfig(locale);
    if (active.current !== generation || configRequest.current !== revision) return;
    setLoadingConfig(false);
    if (result.error) { setConfigError(result.error); setConfig(null); }
    else { setConfig(result.data); setConfigError(null); }
  };

  const matched = boundClient === client;
  const initializing: AuthState = { status: 'initializing', user: null, realmKey };
  const visibleState = matched
    ? !client && preserveInitialState === false && state.status === 'authenticated' ? initializing : state
    : client?.getState() ?? initializing;
  const value: AuthContextValue = { client, loginUi, locale,
    state: visibleState,
    config: matched ? config : null, configError: matched ? configError : null,
    loadingConfig: matched ? loadingConfig : true, reloadConfig };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}
