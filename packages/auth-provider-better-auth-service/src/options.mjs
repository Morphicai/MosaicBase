import { createHash } from 'node:crypto';
import { jwt } from 'better-auth/plugins/jwt';
import { oauthProvider } from '@better-auth/oauth-provider';

export const modelName = (name) => 'op_ba_' + name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
export function authOptions(options = {}) {
  const oauth = oauthProvider({ loginPage: '/login', consentPage: '/consent' });
  const oauthSchema = Object.fromEntries(Object.keys(oauth.schema).map(key => [key, { modelName: modelName(key) }]));
  return {
    baseURL: options.baseURL || 'http://127.0.0.1:8106', secret: options.secret,
    database: options.database,
    user: { modelName: modelName('user') }, session: { modelName: modelName('session') }, verification: { modelName: modelName('verification') },
    account: { modelName: modelName('account'), accountLinking: { enabled: true, disableImplicitLinking: true } },
    emailAndPassword: { enabled: true },
    trustedOrigins: [options.baseURL || 'http://127.0.0.1:8106'],
    advanced: { cookiePrefix: 'optimus-better-auth' },
    plugins: [
      jwt({ jwks: { keyPairConfig: { alg: 'RS256', modulusLength: 2048 } }, schema: { jwks: { modelName: modelName('jwks') } } }),
      oauthProvider({ loginPage: '/login', consentPage: '/consent', scopes: ['openid', 'profile', 'email'],
        schema: oauthSchema, storeClientSecret: { hash: async value => createHash('sha256').update(value).digest('base64url') }, ...(options.clientId ? { generateClientId: () => options.clientId } : {}),
        ...(options.clientSecret ? { generateClientSecret: () => options.clientSecret } : {}) }),
    ],
  };
}
