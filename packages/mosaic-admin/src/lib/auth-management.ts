import { core, CoreError } from './core';
export type ProviderField = { key: string; label: string; type: string; required?: boolean; readOnly?: boolean; disabled?: boolean; defaultValue?: string | boolean | number; help?: string; multiline?: boolean };
export type ProviderManifest = { providerKind: string; displayName: string; sourceKind: string; driverKey: string; sourcePublicFields: ProviderField[]; runtimeSecretFields: ProviderField[]; admin?: { panelKey: string } };
export type AuthConnection = { connectionId: string; connectionKey: string; displayName?: string; driverKey: string; methodKind: string; enabled: boolean; archivedAt?: string; credentialRef?: string; integrationId?: string; publicConfig: Record<string, unknown>; check?: { configuration?: string; reasonCode?: string } };
export type AuthIntegration = { integrationId: string; integrationKey: string; providerKind: string; displayName?: string; enabled: boolean; credentialRef?: string; publicConfig: Record<string, unknown> };
export type AuthRealm = { realmId: string; realmKey: string; name: string; identityDomainId: string; publicConfig: Record<string, unknown> };
export type AuthDomain = { identityDomainId: string; domainKey: string; name: string; linkPolicy: Record<string, unknown> };
export type AuthBinding = { realmId: string; connectionId: string; enabled: boolean; displayOrder: number; isDefault: boolean; bindingConfig?: { displayName?: string } };
export type AuthSnapshot = { identityDomains: AuthDomain[]; realms: AuthRealm[]; connections: AuthConnection[]; bindings: AuthBinding[] };
export type AuthWorkspace = { summary: AuthSnapshot; catalog: ProviderManifest[]; integrations: AuthIntegration[]; archived: AuthConnection[]; tests: AuthConnection[]; readiness: Record<string, unknown>; disputes: Array<Record<string, unknown>> };
/** SQLite emits generated integer IDs as numbers; management forms submit string IDs. */
export function authSnapshot(data: AuthSnapshot): AuthSnapshot {
  return { ...data,
    identityDomains: data.identityDomains.map(d => ({ ...d, identityDomainId: String(d.identityDomainId) })),
    realms: data.realms.map(r => ({ ...r, realmId: String(r.realmId), identityDomainId: String(r.identityDomainId) })),
    connections: data.connections.map(c => ({ ...c, connectionId: String(c.connectionId), ...(c.integrationId == null ? {} : { integrationId: String(c.integrationId) }) })),
    bindings: data.bindings.map(b => ({ ...b, realmId: String(b.realmId), connectionId: String(b.connectionId) })),
  };
}
export async function authWorkspace(token: string): Promise<AuthWorkspace> {
  const [summary, catalog, integrations, archived, tests, readiness, disputes] = await Promise.all([
    core<AuthSnapshot>('auth/control/summary', token), core<ProviderManifest[]>('auth/onboarding/catalog', token), core<AuthIntegration[]>('auth/onboarding/integrations', token),
    core<AuthConnection[]>('auth/control/connections/archived', token), core<AuthConnection[]>('auth/control/connections/test', token), core<Record<string, unknown>>('auth/control/readiness', token), core<Array<Record<string, unknown>>>('auth/control/identifier-disputes', token),
  ]);
  return { summary: authSnapshot(summary), catalog, integrations, archived, tests, readiness, disputes };
}
const key='[A-Za-z0-9_-]{1,100}';
const routes: Array<[string, string]> = [
  ['GET','auth/control/(summary|readiness|identifier-disputes|connections/(archived|test))'],
  ['POST',`auth/control/(identity-domains|connections|realms)`],
  ['POST',`auth/control/identity-domains/${key}/link-policy`],
  ['POST',`auth/control/identifier-disputes/${key}/review`],
  ['POST',`auth/control/realms/${key}(/connections(/${key})?)?`],
  ['POST',`auth/control/connections/${key}/(status|configuration|archive|restore)`],
  ['GET','auth/onboarding/(catalog|integrations)'],
  ['POST','auth/onboarding/(sources|integrations)'],
  ['POST',`auth/onboarding/sources/(integration|connection)/${key}/configuration`],
  ['GET',`auth/onboarding/sources/(integration|connection)/${key}/checks`],
  ['GET',`auth/onboarding/integrations/${key}/(methods|inspection|settings)`],
  ['POST',`auth/onboarding/integrations/${key}/(configuration|status|inspect|settings)`],
  ['POST',`auth/onboarding/integrations/${key}/methods/${key}/import`],
  ['DELETE',`auth/onboarding/integrations/${key}`],
  ['POST',`auth/onboarding/connections/${key}/check`],
  ['GET',`auth/realms/${key}/public-config`],
];
export async function authManagement(request: Request, route: string, user: { type: number }, token: string, origin: string): Promise<Response> {
  if (user.type !== 0) throw new CoreError('forbidden',403);
  if (!routes.some(([method,path]) => method === request.method && new RegExp(`^${path}$`).test(route))) throw new CoreError('notFound',404);
  if (request.method !== 'GET' && request.headers.get('origin') !== origin) throw new CoreError('forbidden',403);
  let body: unknown;
  if(request.method==='POST') {
    if(!request.headers.get('content-type')?.includes('application/json'))throw new CoreError('validation',400);
    const raw=await request.text();if(raw.length>262144)throw new CoreError('validation',400);
    try{body=JSON.parse(raw);}catch{throw new CoreError('validation',400);}
    if(!body||typeof body!=='object'||Array.isArray(body))throw new CoreError('validation',400);
  }
  const data = await core<unknown>(route,token,request.method,body);
  return Response.json(route === 'auth/control/summary' ? authSnapshot(data as AuthSnapshot) : data);
}
