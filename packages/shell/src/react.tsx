'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { SdkRegistry, Shell } from './contracts';

const Context = createContext<Map<string, unknown> | null>(null);
export function ShellProvider({ shell, capabilities, children, loading = 'Loading capabilities…', renderError }: {
  shell: Shell; capabilities: readonly (keyof SdkRegistry)[]; children?: ReactNode;
  loading?: ReactNode; renderError?: (error: Error, retry: () => void) => ReactNode;
}) {
  const signature = JSON.stringify([...new Set(capabilities)]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ shell: Shell; signature: string; attempt: number; sdks?: Map<string, unknown>; error?: Error }>();
  useEffect(() => {
    let active = true;
    const keys = JSON.parse(signature) as Array<keyof SdkRegistry>;
    Promise.all(keys.map(async key => [key, await shell.getSdk(key)] as const)).then(entries => {
      if (active) setState({ shell, signature, attempt, sdks: new Map(entries) });
    }, error => { if (active) setState({ shell, signature, attempt, error: error instanceof Error ? error : new Error(String(error)) }); });
    return () => { active = false; };
  }, [shell, signature, attempt]);
  if (state?.shell !== shell || state.signature !== signature || state.attempt !== attempt) return <>{loading}</>;
  if (state.error) {
    const retry = () => setAttempt(value => value + 1);
    return <>{renderError ? renderError(state.error, retry) : <div role="alert"><p>{state.error.message}</p><button onClick={retry}>Retry</button></div>}</>;
  }
  return <Context.Provider value={state.sdks!}>{children}</Context.Provider>;
}
export function useSdk<K extends keyof SdkRegistry>(capability: K): SdkRegistry[K] {
  const sdks = useContext(Context);
  if (!sdks?.has(capability)) throw new Error(`Capability was not preloaded: ${capability}`);
  return sdks.get(capability) as SdkRegistry[K];
}
