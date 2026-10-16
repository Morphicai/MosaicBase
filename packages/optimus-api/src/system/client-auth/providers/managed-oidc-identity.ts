import axios from 'axios';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { AuthProviderConnection, AuthProviderTransaction, VerifiedExternalIdentity } from '@mosaic-base/auth-provider-contract';
const namespace = 'https://optimus.local/auth/';
export const managedIdentity = (connection: AuthProviderConnection) => connection.publicConfig.identityEvidenceCapability?.['protocol'] === 'optimus-oidc-evidence/v1';
export function managedProofSources(connection: AuthProviderConnection) {
  return (connection.publicConfig.identityEvidenceCapability as any)?.sources || {};
}
function origin(connection: AuthProviderConnection) {
  const url = new URL(String(connection.publicConfig.issuer));
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)) || url.username || url.password || url.hash || url.search) throw new BadRequestException('Managed issuer is invalid');
  return url.origin;
}
export async function readManagedAccount(connection: AuthProviderConnection, subject: string): Promise<{ version: string; autoLinkEligible: boolean }> {
  if (!managedIdentity(connection) || !connection.secrets?.clientSecret || !subject || subject.length > 191) throw new BadRequestException('Account security source is invalid');
  let data;
  try { data = (await axios.get(origin(connection) + '/internal/auth/account-state', { params: { subject }, timeout: 5000, maxRedirects: 0, maxContentLength: 8192,
    headers: { Authorization: 'Basic ' + Buffer.from(String(connection.publicConfig.clientId) + ':' + connection.secrets.clientSecret).toString('base64') } })).data; }
  catch { throw new ServiceUnavailableException('Provider account security is unavailable'); }
  if (data?.subject !== subject || typeof data.version !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(data.version) || typeof data.autoLinkEligible !== 'boolean') throw new BadRequestException('Provider account security is invalid');
  return { version: data.version, autoLinkEligible: data.autoLinkEligible };
}
export async function validateManagedClaims(connection: AuthProviderConnection, claims: Record<string, unknown>) {
  if (!managedIdentity(connection)) return;
  const version = claims[namespace + 'account-security'];
  const current = await readManagedAccount(connection, String(claims.sub));
  if (version !== current.version || claims[namespace + 'link-eligible'] === true && !current.autoLinkEligible) throw new BadRequestException('Provider account security changed; authenticate again');
  let directory;
  try { directory = (await axios.get(origin(connection) + '/auth/methods', { timeout: 5000, maxRedirects: 0, maxContentLength: 65536 })).data; }
  catch { throw new ServiceUnavailableException('Provider methods are unavailable'); }
  const method = directory?.issuer === connection.publicConfig.issuer && directory.methods?.find(item => item.methodKey === claims[namespace + 'method']);
  if (!method?.capabilities?.signIn || method.revision !== claims[namespace + 'method-revision']) throw new BadRequestException('Provider method changed');
}
export function mapManagedIdentity(connection: AuthProviderConnection, transaction: AuthProviderTransaction, identity: VerifiedExternalIdentity, claims: Record<string, unknown>): VerifiedExternalIdentity {
  if (!managedIdentity(connection)) return identity;
  const contacts = claims[namespace + 'contacts'];
  if (!Array.isArray(contacts) || contacts.length > 2) throw new BadRequestException('Provider contact evidence is invalid');
  const sources = managedProofSources(connection), result = { ...identity, accountSecurity: { version: String(claims[namespace + 'account-security']) }, autoLinkEligible: claims[namespace + 'link-eligible'] === true, profile: { ...identity.profile } };
  if (typeof result.profile.email === 'string' && result.profile.email.endsWith('@phone.invalid')) { delete result.profile.email; delete result.profile.emailVerified; }
  const kinds = new Set();
  for (const contact of contacts) {
    if (!contact || Object.keys(contact).some(key => !['kind','value','observedAt','method'].includes(key)) || !['email','phone'].includes(contact.kind) || kinds.has(contact.kind) ||
      typeof contact.value !== 'string' || !contact.value || contact.value.length > 512 || typeof contact.method !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(contact.method) || !sources[contact.kind]) throw new BadRequestException('Provider contact evidence is invalid');
    const observedAt = new Date(contact.observedAt);
    if (!Number.isFinite(observedAt.getTime()) || Math.abs(observedAt.getTime() - identity.authenticatedAt.getTime()) > 60000 || observedAt.getTime() > Date.now() + 60000) throw new BadRequestException('Provider contact evidence is stale');
    const proof = { value: contact.value, source: sources[contact.kind], upstreamIssuer: identity.issuer, upstreamSubject: identity.subject, observedAt, method: contact.method, evidenceRef: 'signed-current-contact' };
    if (contact.kind === 'email') { result.verifiedEmail = proof; result.profile.email = contact.value; result.profile.emailVerified = true; }
    else { result.verifiedPhone = proof; result.profile.phone = contact.value; result.profile.phoneVerified = true; }
    kinds.add(contact.kind);
  }
  if (!contacts.length) result.autoLinkEligible = false;
  return result;
}
export function validateManagedEvidence(connection: AuthProviderConnection, identity: VerifiedExternalIdentity) {
  if (identity.canonicalIdentity) throw new BadRequestException('Managed account has no admitted original identity proof');
  const sources = managedProofSources(connection);
  for (const [kind, proof] of [['email',identity.verifiedEmail],['phone',identity.verifiedPhone]] as const) {
    if (proof && (!managedIdentity(connection) || proof.source !== sources[kind] || proof.evidenceRef !== 'signed-current-contact' || proof.upstreamIssuer !== identity.issuer || proof.upstreamSubject !== identity.subject)) throw new BadRequestException('Managed contact proof is invalid');
  }
}
