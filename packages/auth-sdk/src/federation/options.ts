import type { AuthPublicConfig, AuthState } from '../types';
export interface AuthFactoryOptions {
  realmKey: string;
  applicationKey?: string;
  initialState?: AuthState;
  initialConfig?: AuthPublicConfig;
}
export function authOptions(options: unknown): AuthFactoryOptions {
  const value = options as AuthFactoryOptions | undefined;
  if (!value || typeof value.realmKey !== 'string' || !value.realmKey.trim()) throw new Error('Auth MF requires realmKey');
  return value;
}
