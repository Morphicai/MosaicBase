import { observeUpstream, sessionAssurance, beforeAccountDelete, CONTACT_CLAIM, SECURITY_CLAIM, LINK_CLAIM } from './identity-assurance.mjs';
import { createHash } from 'node:crypto';
import { jwt } from 'better-auth/plugins/jwt';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { magicLink } from 'better-auth/plugins/magic-link';
import { phoneNumber } from 'better-auth/plugins/phone-number';
import { username } from 'better-auth/plugins/username';
import { passkey } from '@better-auth/passkey';
import { createAuthMiddleware, APIError } from 'better-auth/api';
import { oauthProvider } from '@better-auth/oauth-provider';
import { initialSettings, METHOD_CATALOG, METHOD_CLAIM, REVISION_CLAIM, methodConfig, methodReady, deliveryReady, supportsPasskeyOrigin } from './method-catalog.mjs';
import { createDelivery } from './delivery.mjs';

export const modelName = name => 'op_ba_' + name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
export function actualMethod(context) {
  const paths = { '/sign-in/email': 'email', '/sign-in/username': 'username', '/sign-in/email-otp': 'email-otp',
    '/magic-link/verify': 'magic-link', '/phone-number/verify': 'phone-otp', '/passkey/verify-authentication': 'passkey' };
  if (context?.path === '/sign-up/email') return context.body?.username ? 'username' : 'email';
  if (context?.path === '/callback/:id') return context.params?.id;
  return paths[context?.path] || null;
}
export function authOptions(options = {}) {
  const settings = options.authSettings || initialSettings(), baseURL = options.baseURL || 'http://127.0.0.1:8106';
  const email = methodConfig(settings, 'email'), user = methodConfig(settings, 'username');
  const active = key => options.schemaOnly || methodReady(settings, key) && (key !== 'passkey' || supportsPasskeyOrigin(baseURL)), delivery = createDelivery(settings, options);
  const mailReady = deliveryReady(settings, 'mail');
  const oauth = oauthProvider({ loginPage: '/login', consentPage: '/consent' });
  const oauthSchema = Object.fromEntries(Object.keys(oauth.schema).map(key => [key, { modelName: modelName(key) }]));
  const plugins = [
    ...(active('username') ? [username({ schema: { user: { modelName: modelName('user') } } })] : []),
    ...(active('email-otp') ? [emailOTP({ disableSignUp: !methodConfig(settings, 'email-otp').registrationEnabled, expiresIn: 300, allowedAttempts: 3, storeOTP: 'hashed',
      sendVerificationOTP: async ({ email, otp }) => delivery.mail({ to: email, subject: '登录验证码', text: `您的验证码为 ${otp}，5 分钟内有效。请勿与他人分享。` }) })] : []),
    ...(active('magic-link') ? [magicLink({ disableSignUp: !methodConfig(settings, 'magic-link').registrationEnabled, expiresIn: 300, storeToken: 'hashed',
      sendMagicLink: async ({ email, url }) => delivery.mail({ to: email, subject: '登录链接', text: `点击链接完成登录（5 分钟内有效）：\n${url}\n若非本人操作，请忽略此邮件。` }) })] : []),
    ...(active('phone-otp') ? [phoneNumber({ otpLength: 6, expiresIn: 300, allowedAttempts: 3, phoneNumberValidator: value => /^\+[1-9]\d{6,14}$/.test(value),
      sendOTP: data => delivery.sms(data), ...(methodConfig(settings, 'phone-otp').registrationEnabled ? { signUpOnVerification: {
        getTempEmail: phone => createHash('sha256').update(phone).digest('hex') + '@phone.invalid', getTempName: phone => phone,
      } } : {}), schema: { user: { modelName: modelName('user') } } })] : []),
    ...(active('passkey') ? [passkey({ rpID: new URL(baseURL).hostname, rpName: 'Optimus Auth', origin: new URL(baseURL).origin,
      schema: { passkey: { modelName: modelName('passkey') } } })] : []),
  ];
  return {
    baseURL, secret: options.secret, database: options.database,
    user: { modelName: modelName('user'), validateUserInfo: observeUpstream, additionalFields: { authSecurityEpoch: { type: 'string', required: true, defaultValue: 'initial', input: false, returned: false } } }, session: { modelName: modelName('session'), additionalFields: {
      authMethod: { type: 'string', required: false, input: false, returned: false },
      authMethodRevision: { type: 'string', required: false, input: false, returned: false },
      accountSecurityVersion: { type: 'string', required: false, input: false, returned: false },
      contactProofs: { type: 'string', required: false, input: false, returned: false },
      authLinkEligible: { type: 'boolean', required: false, input: false, returned: false },
    } }, verification: { modelName: modelName('verification') },
    account: { modelName: modelName('account'), accountLinking: { enabled: true, disableImplicitLinking: true } },
    emailAndPassword: { enabled: active('email') || active('username'), disableSignUp: !(active('email') && email.registrationEnabled || active('username') && user.registrationEnabled),
      requireEmailVerification: email.requireVerification, revokeSessionsOnPasswordReset: true,
      ...(mailReady && email.recoveryEnabled ? { sendResetPassword: async ({ user, url }) => delivery.mail({ to: user.email, subject: '重设密码', text: `点击链接设置新密码：\n${url}\n若非本人操作，请忽略此邮件。` }) } : {}),
    },
    ...(mailReady ? { emailVerification: { sendOnSignUp: email.requireVerification, sendOnSignIn: email.requireVerification, autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }) => delivery.mail({ to: user.email, subject: '验证邮箱', text: `点击链接验证邮箱：\n${url}` }) } } : {}),
    socialProviders: options.preparedSocialProviders || {},
    disabledPaths: ['/sign-in/phone-number'],
    rateLimit: options.rateLimit || { enabled: true, window: 60, max: 100, customRules: {
      '/email-otp/send-verification-otp': { window: 60, max: 3 }, '/phone-number/send-otp': { window: 60, max: 3 },
      '/sign-in/magic-link': { window: 60, max: 3 }, '/request-password-reset': { window: 60, max: 3 }, '/send-verification-email': { window: 60, max: 3 },
    } },
    hooks: { before: createAuthMiddleware(async context => {
      if (['/sign-in/email', '/sign-in/username', '/sign-up/email'].includes(context.path)) {
        const method = actualMethod(context);
        if (!active(method) || context.path === '/sign-up/email' && !methodConfig(settings, method).registrationEnabled) throw new APIError('FORBIDDEN', { message: '此登录或注册方式未开启' });
      }
      if (['/request-password-reset', '/reset-password'].includes(context.path) && (!mailReady || !email.recoveryEnabled)) throw new APIError('FORBIDDEN', { message: '密码找回尚未开启' });
    }) },
    databaseHooks: { account: { delete: { before: beforeAccountDelete } }, session: { create: { before: async (session, context) => {
      const method = actualMethod(context), definition = METHOD_CATALOG.find(item => item.key === method);
      if (method && (!definition || !active(method))) return false;
      const config = definition ? methodConfig(settings, method) : null;
      return { data: { ...session, authMethod: method || null, authMethodRevision: config ? String(config.revision) : null, ...await sessionAssurance(context.context.adapter, options.secret, session, context, method) } };
    } } } },
    trustedOrigins: [baseURL], advanced: { cookiePrefix: 'optimus-better-auth', ipAddress: { ipAddressHeaders: ['x-optimus-client-ip'] } },
    plugins: [...plugins,
      jwt({ jwks: { keyPairConfig: { alg: 'RS256', modulusLength: 2048 } }, schema: { jwks: { modelName: modelName('jwks') } } }),
      oauthProvider({ loginPage: '/login', consentPage: '/consent', scopes: ['openid', 'profile', 'email'],
        extensions: [{ claims: { idToken: async input => {
          if (!input.sessionId || !input.user) return {};
          const session = await input.ctx.context.adapter.findOne({ model: 'session', where: [{ field: 'id', value: input.sessionId }] });
          return session?.userId === input.user.id && session.authMethod && session.authMethodRevision
            ? { preferred_username: input.user.username || undefined, [METHOD_CLAIM]: session.authMethod, [REVISION_CLAIM]: session.authMethodRevision, [SECURITY_CLAIM]: session.accountSecurityVersion, [CONTACT_CLAIM]: JSON.parse(session.contactProofs || '[]'), [LINK_CLAIM]: session.authLinkEligible === true } : {};
        } } }],
        schema: oauthSchema, storeClientSecret: { hash: async value => createHash('sha256').update(value).digest('base64url') }, ...(options.clientId ? { generateClientId: () => options.clientId } : {}),
        ...(options.clientSecret ? { generateClientSecret: () => options.clientSecret } : {}) }),
    ],
  };
}
