import { assertAuthLoginMode, assertCustomUiDescriptor, type AuthCustomUiDescriptor } from './login-modes';
import type { VerifiedExternalIdentity } from './index';
import { assertNoSensitiveIdentityOutput } from './identity-output';
import { assertAuthMethodIdentity, type AuthMethodLogo } from './method-identity';
import type { AuthFormSchema, AuthChallengeSchema } from './form-schema';

export const AUTH_PROVIDER_PROTOCOL = 'optimus.auth-credential/v1' as const;

/** Server-owned scope, fixed before any user proof reaches a supplier. */
export interface ProviderFlowContext {
  protocol: typeof AUTH_PROVIDER_PROTOCOL;
  transactionId: string;
  realmKey: string;
  identityDomainId: string;
  integrationId: string | null;
  connectionId: string;
  methodKey: string;
  configFingerprint: string;
  nonce: string;
  expiresAt: string;
}

export interface ProviderMethod {
  methodKey: string;
  kind: string;
  slug: string;
  name: string;
  icon: string;
  logo?: AuthMethodLogo;
  mode: 'redirect' | 'form' | 'custom-ui';
  ui?: AuthCustomUiDescriptor;
  form?: AuthFormSchema;
  challenge?: AuthChallengeSchema;
  upstreamState: 'enabled' | 'disabled' | 'unknown';
  capabilities: { signIn: boolean; signUp: boolean; recovery: boolean };
  identifierKinds?: Array<'username' | 'email' | 'phone'>;
  credentialRequest?: Record<string, unknown>;
  upstreamConfig?: Record<string, unknown>;
}

export interface ProviderMethodDirectory {
  protocol: typeof AUTH_PROVIDER_PROTOCOL;
  providerKind: string;
  configFingerprint: string;
  observedAt: string;
  complete: boolean;
  methods: ProviderMethod[];
}

/** Only non-federated credential validation uses this private request. OIDC uses standard endpoints. */
export interface ProviderCredentialRequest {
  context: ProviderFlowContext;
  input: Record<string, unknown>;
}

export type SerializedProviderIdentity = Omit<VerifiedExternalIdentity, 'authenticatedAt' | 'expiresAt'> & {
  authenticatedAt: string;
  expiresAt?: string;
};

export interface ProviderCompleteResponse {
  protocol: typeof AUTH_PROVIDER_PROTOCOL;
  /** Identity and fixed context live inside the independently signed JWS. */
  proof: string;
}

const CONTEXT_KEYS = ['protocol', 'transactionId', 'realmKey', 'identityDomainId', 'integrationId',
  'connectionId', 'methodKey', 'configFingerprint', 'nonce', 'expiresAt'];
const PROFILE_KEYS = ['email', 'emailVerified', 'displayName', 'nickname', 'name', 'avatar', 'username', 'phone', 'phoneVerified'];

export function parseProviderContext(value: unknown, now = Date.now()): ProviderFlowContext {
  if (!record(value) || value.protocol !== AUTH_PROVIDER_PROTOCOL ||
      Object.keys(value).some(key => !CONTEXT_KEYS.includes(key))) throw new Error('Provider context is invalid');
  for (const key of CONTEXT_KEYS.filter(key => key !== 'protocol' && key !== 'expiresAt' && key !== 'integrationId')) {
    if (typeof value[key] !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(value[key] as string)) {
      throw new Error('Provider context field is invalid: ' + key);
    }
  }
  if (value.integrationId !== null && (typeof value.integrationId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.integrationId))) {
    throw new Error('Provider context integration is invalid');
  }
  const expiresAt = Date.parse(String(value.expiresAt));
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 10 * 60_000) {
    throw new Error('Provider context has expired or exceeds the allowed lifetime');
  }
  return { ...value, expiresAt: new Date(expiresAt).toISOString() } as unknown as ProviderFlowContext;
}

export function providerContextsMatch(a: ProviderFlowContext, b: ProviderFlowContext): boolean {
  return CONTEXT_KEYS.every(key => a[key as keyof ProviderFlowContext] === b[key as keyof ProviderFlowContext]);
}

export function providerAccountIssuer(integrationId: string, identityDomainId: string): string {
  if (![integrationId, identityDomainId].every(value => /^[A-Za-z0-9._:-]{1,128}$/.test(value))) {
    throw new Error('Provider account scope is invalid');
  }
  return 'optimus://provider/' + encodeURIComponent(integrationId) + '/' + encodeURIComponent(identityDomainId);
}

/** Reject token-bearing output before signing; profile fields remain display-only. */
export function serializeProviderIdentity(value: VerifiedExternalIdentity): SerializedProviderIdentity {
  const result = JSON.parse(JSON.stringify(value)) as SerializedProviderIdentity;
  parseProviderIdentity(result, value.connectionId);
  return result;
}

export function parseProviderIdentity(value: unknown, connectionId: string, now = Date.now()): VerifiedExternalIdentity {
  if (!record(value)) throw new Error('Provider identity is invalid');
  const allowed = ['connectionId', 'issuer', 'subject', 'authenticatedAt', 'expiresAt', 'evidence',
    'canonicalIdentity', 'verifiedEmail', 'verifiedPhone', 'profile', 'accountSecurity', 'autoLinkEligible'];
  if (Object.keys(value).some(key => !allowed.includes(key)) || value.connectionId !== connectionId ||
      !boundedString(value.issuer, 191) || !boundedString(value.subject, 191) || !record(value.evidence) ||
      !boundedString(value.evidence.protocol, 100)) throw new Error('Provider identity source is invalid');
  assertNoSensitiveIdentityOutput(value);
  if (value.accountSecurity !== undefined && (!record(value.accountSecurity) || Object.keys(value.accountSecurity).some(key => key !== 'version') || !boundedString(value.accountSecurity.version, 128))) throw new Error('Provider account security is invalid');
  if (value.autoLinkEligible !== undefined && typeof value.autoLinkEligible !== 'boolean') throw new Error('Provider linking eligibility is invalid');
  if (Object.keys(value.evidence).some(key => !['protocol','algorithm','accessTokenType'].includes(key))) {
    throw new Error('Provider identity evidence is invalid');
  }
  const authenticatedAt = new Date(String(value.authenticatedAt));
  if (!Number.isFinite(authenticatedAt.getTime()) || authenticatedAt.getTime() > now + 60_000 ||
      authenticatedAt.getTime() < now - 10 * 60_000) throw new Error('Provider identity is not from a current authentication');
  const expiresAt = value.expiresAt === undefined ? undefined : new Date(String(value.expiresAt));
  if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now)) {
    throw new Error('Provider identity has expired');
  }
  if (value.profile !== undefined && (!record(value.profile) ||
      Object.entries(value.profile).some(([key, item]) => !PROFILE_KEYS.includes(key) ||
        !['string', 'boolean'].includes(typeof item) || (typeof item === 'string' && item.length > 2048)))) {
    throw new Error('Provider profile is not an allowed display profile');
  }
  if (value.canonicalIdentity !== undefined && (!record(value.canonicalIdentity) ||
      Object.keys(value.canonicalIdentity).some(key => !['issuer','subject','proof'].includes(key)) ||
      !boundedString(value.canonicalIdentity.issuer, 191) || !boundedString(value.canonicalIdentity.subject, 191) ||
      !boundedString(value.canonicalIdentity.proof, 100) || !/^[a-z][a-z0-9-]{0,99}$/.test(String(value.canonicalIdentity.proof)))) {
    throw new Error('Provider account anchor is invalid');
  }
  // The Runtime performs source-specific proof admission after the signed envelope is checked.
  for (const key of ['verifiedEmail', 'verifiedPhone']) {
    const contact = value[key];
    if (contact !== undefined) {
      const keys = ['value','source','upstreamIssuer','upstreamSubject','observedAt','method','evidenceRef'];
      if (!record(contact) || Object.keys(contact).some(name => !keys.includes(name)) ||
          keys.filter(name => name !== 'observedAt').some(name => !boundedString(contact[name], name === 'value' ? 512 : 191))) {
        throw new Error('Provider contact proof is invalid');
      }
      const observed = Date.parse(String(contact.observedAt));
      if (!Number.isFinite(observed) || observed > now + 60_000 || Math.abs(observed - authenticatedAt.getTime()) > 60_000) {
        throw new Error('Provider contact proof time is invalid');
      }
    }
  }
  const identity = { ...value, authenticatedAt, ...(expiresAt ? { expiresAt } : {}) } as unknown as VerifiedExternalIdentity;
  if (identity.verifiedEmail) identity.verifiedEmail.observedAt = new Date(String(identity.verifiedEmail.observedAt));
  if (identity.verifiedPhone) identity.verifiedPhone.observedAt = new Date(String(identity.verifiedPhone.observedAt));
  return identity;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function boundedString(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum;
}
