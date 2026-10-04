import { createHash } from 'node:crypto';
import { jwt } from 'better-auth/plugins/jwt';
import { oauthProvider } from '@better-auth/oauth-provider';
import { initialSettings, METHOD_CATALOG, METHOD_CLAIM, REVISION_CLAIM } from './method-catalog.mjs';

export const modelName = (name) => 'op_ba_' + name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
export function authOptions(options = {}) {
  const settings = options.authSettings || initialSettings();
  const socialProviders = Object.fromEntries(METHOD_CATALOG.filter(method => method.social && settings.methods[method.key].enabled).map(method => [method.key,
    { clientId: settings.methods[method.key].clientId, clientSecret: settings.methods[method.key].clientSecret,
      ...(method.key === 'microsoft' ? { tenantId: settings.methods[method.key].tenantId } : {}),
      ...(options.socialProviders?.[method.key] || {}) }]));
  const oauth = oauthProvider({ loginPage: '/login', consentPage: '/consent' });
  const oauthSchema = Object.fromEntries(Object.keys(oauth.schema).map(key => [key, { modelName: modelName(key) }]));
  return {
    baseURL: options.baseURL || 'http://127.0.0.1:8106', secret: options.secret,
    database: options.database,
    user: { modelName: modelName('user') }, session: { modelName: modelName('session'), additionalFields: {
      authMethod: { type: 'string', required: false, input: false, returned: false },
      authMethodRevision: { type: 'string', required: false, input: false, returned: false },
    } }, verification: { modelName: modelName('verification') },
    account: { modelName: modelName('account'), accountLinking: { enabled: true, disableImplicitLinking: true } },
    emailAndPassword: { enabled: settings.methods.email.enabled, disableSignUp: !settings.methods.email.registrationEnabled },
    socialProviders,
    databaseHooks: { session: { create: { before: async (session, context) => {
      const method = ['/sign-in/email', '/sign-up/email'].includes(context?.path) ? 'email'
        : context?.path === '/callback/:id' ? context.params?.id : null;
      const configured = settings.methods[method];
      if (method && !configured?.enabled) return false;
      return { data: { ...session, authMethod: method || null, authMethodRevision: configured ? String(configured.revision) : null } };
    } } } },
    trustedOrigins: [options.baseURL || 'http://127.0.0.1:8106'],
    advanced: { cookiePrefix: 'optimus-better-auth' },
    plugins: [
      jwt({ jwks: { keyPairConfig: { alg: 'RS256', modulusLength: 2048 } }, schema: { jwks: { modelName: modelName('jwks') } } }),
      oauthProvider({ loginPage: '/login', consentPage: '/consent', scopes: ['openid', 'profile', 'email'],
        extensions: [{ claims: { idToken: async input => {
          if (!input.sessionId || !input.user) return {};
          const session = await input.ctx.context.adapter.findOne({ model: 'session', where: [{ field: 'id', value: input.sessionId }] });
          return session?.userId === input.user.id && session.authMethod && session.authMethodRevision
            ? { [METHOD_CLAIM]: session.authMethod, [REVISION_CLAIM]: session.authMethodRevision } : {};
        } } }],
        schema: oauthSchema, storeClientSecret: { hash: async value => createHash('sha256').update(value).digest('base64url') }, ...(options.clientId ? { generateClientId: () => options.clientId } : {}),
        ...(options.clientSecret ? { generateClientSecret: () => options.clientSecret } : {}) }),
    ],
  };
}
