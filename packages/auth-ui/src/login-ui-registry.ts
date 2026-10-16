import type { ComponentType, LazyExoticComponent } from 'react';
import type { AuthAdapterResponse, AuthMethod, AuthResult, AuthUser } from '@mosaic-base/auth-sdk';

export interface ProviderLoginProps {
  method: AuthMethod;
  context: { transactionId: string; mode: 'custom-ui' };
  bridge: { invoke(action: string, values?: Record<string, unknown>): Promise<AuthResult<AuthAdapterResponse>> };
  onReady(completionTicket: string): Promise<AuthResult<{ user: AuthUser }>>;
  onCancel(): Promise<AuthResult<{ cancelled: true }>>;
}
export type ProviderLoginComponent = ComponentType<ProviderLoginProps> | LazyExoticComponent<ComponentType<ProviderLoginProps>>;
export interface LoginUiRegistry {
  register(componentKey: string, component: ProviderLoginComponent): void;
  get(componentKey: string): ProviderLoginComponent | null;
}
/** Deployment-owned registry. Remote URLs and supplier JSON never become executable code. */
export function createLoginUiRegistry(): LoginUiRegistry {
  const components = new Map<string, ProviderLoginComponent>();
  return {
    register(key, component) {
      if (!/^[a-z][a-z0-9._:-]{0,63}$/.test(key) || !component) throw new Error('Invalid login UI registration');
      if (components.has(key)) throw new Error('Login UI is already registered: ' + key);
      components.set(key, component);
    },
    get: key => components.get(key) || null,
  };
}
