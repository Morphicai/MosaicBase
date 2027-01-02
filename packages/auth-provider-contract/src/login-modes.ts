/** Login presentation is independent of supplier-specific authentication steps. */
export type AuthLoginMode = 'form' | 'redirect' | 'custom-ui';
export interface AuthCustomUiDescriptor {
  componentKey: string;
  mfCapability?: string;
  mfExpose?: string;
}
export interface AuthAdapterActionResult {
  /** JSON for the supplier's own component. Never include credentials or user proofs. */
  data?: Record<string, unknown>;
  form?: import("./form-schema").AuthFormSchema;
  challenge?: import("./form-schema").AuthChallengeSchema;
  /** Private server state, never sent to SDK/UI. */
  state?: Record<string, unknown>;
  /** Server-only verified output, converted by Core to a one-time completion ticket. */
  identity?: import('./index').VerifiedExternalIdentity;
}
export function assertAuthLoginMode(value: unknown): asserts value is AuthLoginMode {
  if (!['form', 'redirect', 'custom-ui'].includes(value as string)) throw new Error('Invalid auth login mode');
}
export function assertCustomUiDescriptor(value: unknown): asserts value is AuthCustomUiDescriptor {
  const allowedKeys = new Set(['componentKey', 'mfCapability', 'mfExpose']);
  if (!record(value) || Object.keys(value).some(key => !allowedKeys.has(key)) ||
      typeof value.componentKey !== 'string' || !/^[a-z][a-z0-9._:-]{0,63}$/.test(value.componentKey)) throw new Error('Invalid auth login component');
  if (value.mfCapability !== undefined &&
      (typeof value.mfCapability !== 'string' || !/^[a-z][a-z0-9._-]{0,127}$/.test(value.mfCapability))) {
    throw new Error('Invalid auth login MF capability');
  }
  if (value.mfExpose !== undefined &&
      (typeof value.mfExpose !== 'string' || !/^\.\/[A-Za-z0-9._/-]{1,63}$/.test(value.mfExpose))) {
    throw new Error('Invalid auth login MF expose');
  }
}
export function assertAdapterInput(value: unknown): asserts value is Record<string, unknown> {
  if (!record(value)) throw new Error('Invalid adapter input');
  boundedJson(value);
}
export function assertAdapterPublicData(value: unknown): asserts value is Record<string, unknown> {
  assertAdapterInput(value);
  const visit = (item: unknown): void => {
    if (!item || typeof item !== 'object') return;
    for (const [key, child] of Object.entries(item)) {
      if (/(?:password|secret|token|authorization|cookie|privatekey|credential|identity|subject|userid)/i.test(key.replace(/[-_]/g, ''))) throw new Error('Adapter output contains credential material');
      visit(child);
    }
  };
  visit(value);
}
function boundedJson(value: unknown): void {
  if (JSON.stringify(value).length > 65536) throw new Error('Adapter payload is too large');
  const visit = (item: unknown, depth: number): void => {
    if (depth > 16 || item === undefined || typeof item === 'function' || typeof item === 'symbol' || typeof item === 'bigint' ||
        typeof item === 'number' && !Number.isFinite(item)) throw new Error('Invalid adapter JSON');
    if (item && typeof item === 'object') {
      if (!Array.isArray(item) && !record(item)) throw new Error('Invalid adapter JSON');
      for (const [key, child] of Object.entries(item)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Invalid adapter key');
        visit(child, depth + 1);
      }
    }
  };
  visit(value, 0);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}
