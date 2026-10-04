import { assertAuthLoginMode, assertCustomUiDescriptor, type AuthCustomUiDescriptor } from './login-modes';
import type { AuthProviderConnection } from './index';
import type { ProviderMethod } from './service-protocol';
import { assertSafeSettingsOutput } from './settings';
import { NativeCredentialRequestDescriptor, parseLocalPasswordPolicy } from './native-password';
import { assertAuthMethodIdentity, type AuthMethodLogo } from './method-identity';
import { assertAuthFormSchema, assertAuthChallengeSchema, type AuthFormSchema, type AuthChallengeSchema } from './form-schema';

export interface ProviderInspectionContext {
  providerKind: string;
  integrationKey: string;
  publicConfig: Record<string, unknown>;
  secrets?: Record<string, string>;
  configRevision: string;
  signal?: AbortSignal;
}

export interface ProviderInspectedMethod extends ProviderMethod {
  configuration: 'passed' | 'needs_setup' | 'unknown';
  /** Provider-owned default listing; hidden observations still enforce login admission. */
  listed: boolean;
}

export interface ProviderInspection {
  providerKind: string;
  scope: { key: string; displayName?: string };
  connectionStatus: 'ready' | 'needs_setup' | 'unknown';
  observedAt: string;
  validUntil: string;
  configRevision: string;
  coverage: { complete: boolean; description: string };
  methods: ProviderInspectedMethod[];
  issues: Array<{ code: string; message: string; methodKey?: string }>;
  actions: Array<{ key: string; kind: 'edit_connection' | 'open_dashboard' | 'retry_check'; label: string; url?: string }>;
}

/** Server-only method description. Never accept driver/config selection from a browser. */
export interface ProviderMethodDescriptor {
  driverKey: string;
  methodKind: string;
  mode: 'redirect' | 'form' | 'custom-ui';
  publicConfig: Record<string, unknown>;
}

export interface ProviderPublicMethod {
  kind: string;
  slug: string;
  name: string;
  icon: string;
  logo?: AuthMethodLogo;
  mode: 'redirect' | 'form' | 'custom-ui';
  ui?: AuthCustomUiDescriptor;
  form?: AuthFormSchema;
  challenge?: AuthChallengeSchema;
  credentialRequest?: NativeCredentialRequestDescriptor;
}

export interface ProviderPublicationContext {
  kind: string | null;
  methodKey: string | null;
  displayName: string;
  slug?: string;
  icon?: string;
  logo?: AuthMethodLogo;
  capabilities?: { signIn: boolean; signUp: boolean; recovery: boolean };
}

export function assertProviderPublicMethod(value: ProviderPublicMethod): void {
  shape(value, ['kind', 'slug', 'name', 'icon', 'logo', 'mode', 'ui', 'form', 'challenge', 'credentialRequest']);
  if (!identifier(value.kind) || value.kind.length > 32 ||
      !['redirect', 'form', 'custom-ui'].includes(value.mode)) throw new Error('Invalid public provider method');
  assertAuthMethodIdentity(value);
  if (value.mode === "custom-ui") assertCustomUiDescriptor(value.ui);
  else if (value.ui !== undefined) throw new Error("UI descriptor requires custom-ui mode");
  if (value.form !== undefined) assertAuthFormSchema(value.form);
  if (value.challenge !== undefined) assertAuthChallengeSchema(value.challenge);
  if (value.credentialRequest) {
    const request = value.credentialRequest;
    shape(request, ['mode', 'providerKind', 'connectionKey', 'identifierKinds', 'password', 'registrationEnabled', 'recoveryEnabled', 'requireVerifiedIdentifier']);
    shape(request.password, ['minimumLength', 'maximumLength']);
    if (value.mode !== 'form' || request.mode !== 'form' || request.providerKind !== 'username-password' ||
        typeof request.connectionKey !== 'string' || !request.connectionKey) throw new Error('Invalid public credential policy');
    parseLocalPasswordPolicy({ version: 1, loginIdentifiers: request.identifierKinds, password: request.password,
      registrationEnabled: request.registrationEnabled, recoveryEnabled: request.recoveryEnabled, requireVerifiedIdentifier: request.requireVerifiedIdentifier });
  }
}

export interface ProviderRuntimeCheck {
  configuration: 'passed' | 'needs_setup' | 'unknown';
  reasonCode?: string;
  message?: string;
}

export interface ProviderInspectionAdapter {
  inspect(context: ProviderInspectionContext): Promise<ProviderInspection>;
  describeMethod(context: ProviderInspectionContext, methodKey: string): ProviderMethodDescriptor | null;
  checkRuntime(connection: AuthProviderConnection): ProviderRuntimeCheck;
  describePublicMethod(connection: AuthProviderConnection, method: ProviderPublicationContext): ProviderPublicMethod | null;
}

const methodKeys = ['methodKey', 'kind', 'slug', 'name', 'icon', 'logo', 'mode', 'ui', 'form', 'challenge', 'upstreamState', 'configuration', 'capabilities', 'identifierKinds', 'listed'];
const identifier = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(value);
function shape(value: any, allowed: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new Error('Invalid provider inspection shape');
}

export function assertProviderInspection(value: ProviderInspection): void {
  shape(value, ['providerKind', 'scope', 'connectionStatus', 'observedAt', 'validUntil', 'configRevision', 'coverage', 'methods', 'issues', 'actions']);
  assertSafeSettingsOutput(value);
  shape(value.scope, ['key', 'displayName']);
  shape(value.coverage, ['complete', 'description']);
  if (!identifier(value.providerKind) || typeof value.scope.key !== 'string' || !value.scope.key || value.scope.key.length > 512 ||
      !['ready', 'needs_setup', 'unknown'].includes(value.connectionStatus) || !value.configRevision ||
      !Number.isFinite(Date.parse(value.observedAt)) || !Number.isFinite(Date.parse(value.validUntil)) || Date.parse(value.validUntil) <= Date.parse(value.observedAt) ||
      typeof value.coverage.complete !== 'boolean' || typeof value.coverage.description !== 'string' ||
      !Array.isArray(value.methods) || value.methods.length > 128 || !Array.isArray(value.issues) || !Array.isArray(value.actions)) throw new Error('Invalid provider inspection');
  const seen = new Set<string>();
  for (const method of value.methods) {
    shape(method, methodKeys);
    shape(method.capabilities, ['signIn', 'signUp', 'recovery']);
    if (!identifier(method.methodKey) || !identifier(method.kind) || seen.has(method.methodKey) || typeof method.listed !== 'boolean' ||
        !['redirect', 'form', 'custom-ui'].includes(method.mode) || !['enabled', 'disabled', 'unknown'].includes(method.upstreamState) ||
        !['passed', 'needs_setup', 'unknown'].includes(method.configuration) || (['signIn', 'signUp', 'recovery'] as const).some(key => typeof method.capabilities[key] !== 'boolean')) throw new Error('Invalid provider method');
    assertAuthMethodIdentity(method);
    if (method.mode === "custom-ui") assertCustomUiDescriptor(method.ui);
    else if (method.ui !== undefined) throw new Error("UI descriptor requires custom-ui mode");
    if (method.form !== undefined) assertAuthFormSchema(method.form);
    if (method.challenge !== undefined) assertAuthChallengeSchema(method.challenge);
    seen.add(method.methodKey);
  }
  for (const issue of value.issues) {
    shape(issue, ['code', 'message', 'methodKey']);
    if (!identifier(issue.code) || typeof issue.message !== 'string' || issue.message.length > 1000 || issue.methodKey !== undefined && !identifier(issue.methodKey)) throw new Error('Invalid provider issue');
  }
  for (const action of value.actions) {
    shape(action, ['key', 'kind', 'label', 'url']);
    if (!identifier(action.key) || typeof action.label !== 'string' || !['edit_connection', 'open_dashboard', 'retry_check'].includes(action.kind)) throw new Error('Invalid provider action');
    if (action.url) {
      const url = new URL(action.url);
      if (action.kind !== 'open_dashboard' || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Unsafe provider dashboard URL');
    }
  }
}
