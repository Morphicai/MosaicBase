import { isIP } from 'node:net';
export const METHOD_CLAIM = 'https://optimus.local/auth/method';
export const REVISION_CLAIM = 'https://optimus.local/auth/method-revision';
const fieldEnglish = {
  registrationEnabled: { label: 'Allow registration' }, requireVerification: { label: 'Verify email before sign-in', help: 'Shared by email/password and username/password. Requires email delivery.' }, recoveryEnabled: { label: 'Allow password recovery', help: 'Requires email delivery.' },
  tenantId: { label: 'Tenant ID', help: 'Use common or a specific tenant ID.' }, privateKey: { label: 'Apple private key (.p8)' },
  host: { label: 'SMTP host' }, port: { label: 'SMTP port' }, secure: { label: 'Use implicit TLS (usually port 465)' }, user: { label: 'SMTP username' }, smtpPass: { label: 'SMTP password' }, from: { label: 'Sender' },
};
const field = (key, label, type = 'string', extra = {}) => ({ key, label, type, ...extra,
  i18n: { 'en-US': { label, ...(extra.help ? { help: extra.help } : {}), ...fieldEnglish[key] } } });
const methodEnglish = {
  email: { name: 'Email and password' }, username: { name: 'Username and password', help: 'Registration asks for email and username; sign-in uses username and password. Email verification follows the email/password rule.' },
  'email-otp': { name: 'Email verification code' }, 'magic-link': { name: 'Email sign-in link' }, 'phone-otp': { name: 'Phone verification code', help: 'Use an international-format phone number. Messages are sent through the configured Twilio channel.' },
  passkey: { name: 'Passkey', help: 'Sign in with another method first, then add a passkey on the provider account page. Register again after changing the domain.' },
  apple: { name: 'Apple', help: 'The server creates and refreshes the client secret. Real Apple authorization requires a registered HTTPS callback domain; localhost is unsupported.' },
  wechat: { name: 'WeChat', help: 'Use a WeChat Open Platform website application and its registered callback domain. Sign-in opens the official QR page.' },
  mail: { name: 'Email delivery (SMTP)', help: 'TLS delivery for codes, sign-in links, verification and password recovery.' }, sms: { name: 'SMS delivery (Twilio)', help: 'Use an international-format sender number and enable delivery to the destination region in your Twilio account.' },
};
const withUi = definition => ({ ...definition, i18n: { 'en-US': { name: definition.name, ...(definition.help ? { help: definition.help } : {}), ...methodEnglish[definition.key] } } });
const registration = field('registrationEnabled', '允许注册', 'boolean', { default: true });
const clientFields = [field('clientId', 'Client ID', 'string', { required: true }), field('clientSecret', 'Client Secret', 'secret', { required: true })];
const social = (key, name, extra = {}) => ({ key, name, slug: key, icon: key, social: true, fields: clientFields,
  helpUrl: `https://better-auth.com/docs/authentication/${key}`, ...extra });
export const METHOD_CATALOG = [
  { key: 'email', name: '邮箱密码', slug: 'email', icon: 'email', fields: [registration,
    field('requireVerification', '登录前验证邮箱', 'boolean', { help: '邮箱密码和用户名密码共用此规则，需要邮件通道。' }),
    field('recoveryEnabled', '允许找回密码', 'boolean', { help: '需要邮件通道。' })] },
  { key: 'username', name: '用户名密码', slug: 'username-password', icon: 'username-password', fields: [registration], help: '注册时填写邮箱和用户名；登录时只输入用户名和密码。邮箱验证规则与邮箱密码共用。' },
  { key: 'email-otp', name: '邮箱验证码', slug: 'email', icon: 'email', delivery: 'mail', fields: [registration] },
  { key: 'magic-link', name: '邮箱登录链接', slug: 'email', icon: 'email', delivery: 'mail', fields: [registration] },
  { key: 'phone-otp', name: '手机验证码', slug: 'phone', icon: 'phone', delivery: 'sms', fields: [registration], help: '使用国际格式手机号，例如 +8613800138000；短信由 Twilio 通道发送。' },
  { key: 'passkey', name: 'Passkey 通行密钥', slug: 'passkey', icon: 'passkey', fields: [], help: '先通过其它方式登录，再在供应商账号安全页面添加通行密钥。域名变更后需要重新登记。' },
  social('google', 'Google'), social('github', 'GitHub'),
  social('microsoft', 'Microsoft', { fields: [...clientFields, field('tenantId', 'Tenant ID', 'string', { required: true, default: 'common', help: 'common 或指定租户 ID' })] }),
  social('apple', 'Apple', { fields: [field('clientId', 'Services ID', 'string', { required: true }),
    field('teamId', 'Team ID', 'string', { required: true }), field('keyId', 'Key ID', 'string', { required: true }),
    field('privateKey', 'Apple 私钥 (.p8)', 'secret', { required: true, multiline: true })],
    help: '服务端自动生成并更新 Client Secret。Apple 要求已登记的 HTTPS 回调域名，localhost 不能用于真实授权。' }),
  social('facebook', 'Facebook'), social('discord', 'Discord'), social('gitlab', 'GitLab'), social('linkedin', 'LinkedIn'),
  social('twitter', 'X / Twitter'), social('wechat', '微信', { help: '微信开放平台的网站应用；登记授权回调域名。跳转到微信官方扫码页面。' }),
  social('slack', 'Slack'), social('tiktok', 'TikTok', { fields: [field('clientKey', 'Client Key', 'string', { required: true }), clientFields[1]] }),
  social('line', 'LINE'), social('twitch', 'Twitch'), social('spotify', 'Spotify'), social('reddit', 'Reddit'), social('notion', 'Notion'), social('zoom', 'Zoom'),
].map(withUi);
export const DELIVERY_CATALOG = [
  { key: 'mail', name: '邮件发送（SMTP）', fields: [
    field('host', 'SMTP 主机', 'string', { required: true }), field('port', 'SMTP 端口', 'number', { required: true, default: 587 }),
    field('secure', '使用隐式 TLS（通常为 465 端口）', 'boolean'), field('user', 'SMTP 用户名', 'string', { required: true }),
    field('smtpPass', 'SMTP 密码', 'secret', { required: true }), field('from', '发件邮箱', 'string', { required: true }),
  ], help: '启用 TLS 加密发送；用于验证码、登录链接、邮箱验证和密码找回。', helpUrl: 'https://nodemailer.com/smtp' },
  { key: 'sms', name: '短信发送（Twilio）', fields: [field('accountSid', 'Account SID', 'string', { required: true }),
    field('authToken', 'Auth Token', 'secret', { required: true }), field('from', '发送号码', 'string', { required: true })],
    help: '发送号码使用国际格式。Twilio 账号需具备目标号码所在地区的发送权限。', helpUrl: 'https://www.twilio.com/docs/messaging/api/message-resource' },
].map(withUi);
const defaults = definition => ({ enabled: definition.key === 'email', revision: 1,
  ...Object.fromEntries(definition.fields.map(item => [item.key, item.default ?? (item.type === 'boolean' ? false : item.type === 'number' ? 0 : '')])) });
export function initialSettings() { return { methods: {} }; }
export const methodConfig = (settings, key) => ({ ...defaults(METHOD_CATALOG.find(item => item.key === key)), ...settings.methods[key] });
export const deliveryConfig = (settings, key) => ({ ...defaults(DELIVERY_CATALOG.find(item => item.key === key)), ...settings.delivery?.[key] });
export function supportsPasskeyOrigin(baseURL) {
  const url = new URL(baseURL);
  return !isIP(url.hostname.replace(/^\[|\]$/g, '')) && (url.protocol === 'https:' || url.protocol === 'http:' && url.hostname === 'localhost');
}
const complete = (definition, config) => definition.fields.every(item => !item.required || typeof config[item.key] === 'boolean' || !!config[item.key]);
export const deliveryReady = (settings, key) => { const config = deliveryConfig(settings, key); return config.enabled && complete(DELIVERY_CATALOG.find(item => item.key === key), config); };
export function methodReady(settings, key) {
  const definition = METHOD_CATALOG.find(item => item.key === key), config = methodConfig(settings, key);
  return config.enabled && complete(definition, config) && (!definition.delivery || deliveryReady(settings, definition.delivery)) &&
    (!['email', 'username'].includes(key) || !methodConfig(settings, 'email').requireVerification || deliveryReady(settings, 'mail'));
}
function safeView(definition, config) {
  return { name: definition.name, i18n: definition.i18n, enabled: config.enabled, revision: String(config.revision), fields: definition.fields,
    ...(definition.help ? { help: definition.help } : {}), ...(definition.helpUrl ? { helpUrl: definition.helpUrl } : {}),
    ...Object.fromEntries(definition.fields.map(item => item.type === 'secret' ? [item.key + 'Configured', !!config[item.key]] : [item.key, config[item.key]])) };
}
export function methodView(definition, settings, baseURL) {
  const config = methodConfig(settings, definition.key);
  return { ...safeView(definition, config), methodKey: definition.key, slug: definition.slug, icon: definition.icon, mode: 'redirect',
    ready: methodReady(settings, definition.key) && (definition.key !== 'passkey' || supportsPasskeyOrigin(baseURL)), interaction: definition.social ? 'social' : definition.key,
    ...(definition.key === 'passkey' && !supportsPasskeyOrigin(baseURL) ? { help: '当前供应商使用 IP 地址，浏览器无法登记 Passkey。请部署到 HTTPS 域名；本地测试可使用 localhost。', i18n: { ...definition.i18n, 'en-US': { ...definition.i18n?.['en-US'], help: 'This provider uses an IP address. Deploy to an HTTPS DNS name, or use localhost for local passkey tests.' } } } : {}),
    ...(definition.social ? { callbackUrl: new URL('/api/auth/callback/' + definition.key, baseURL).toString() } : {}),
    ...(definition.delivery ? { dependency: definition.delivery, dependencyReady: deliveryReady(settings, definition.delivery) } : {}) };
}
export const deliveryView = (definition, settings) => ({ ...safeView(definition, deliveryConfig(settings, definition.key)), methodKey: 'delivery-' + definition.key, ready: deliveryReady(settings, definition.key), category: 'delivery' });
function validateInput(definition, current, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.enabled !== 'boolean' ||
      Object.keys(input).some(key => key !== 'enabled' && !definition.fields.some(item => item.key === key))) throw Error('Invalid configuration fields');
  const next = { ...current, enabled: input.enabled, revision: current.revision + 1 };
  for (const item of definition.fields) {
    const value = input[item.key];
    if (value === undefined || item.type === 'secret' && value === '') continue;
    if (item.type === 'boolean') { if (typeof value !== 'boolean') throw Error('Invalid boolean'); }
    else if (item.type === 'number') { if (!Number.isInteger(value) || value < 1 || value > 65535) throw Error('Invalid port'); }
    else if (typeof value !== 'string' || value.length > 8192 || (item.type !== 'secret' && /[\r\n]/.test(value))) throw Error('Invalid field');
    next[item.key] = typeof value === 'string' ? value.trim() : value;
  }
  if (next.enabled && !complete(definition, next)) throw Error('请填写此配置的必填项');
  return next;
}
export function applyMethodChange(settings, key, input) {
  const next = structuredClone(settings);
  if (key.startsWith('delivery-')) {
    const id = key.slice(9), definition = DELIVERY_CATALOG.find(item => item.key === id);
    if (!definition) throw Error('Invalid delivery configuration');
    const config = validateInput(definition, deliveryConfig(settings, id), input);
    if (config.enabled && id === 'mail' && (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(config.from) || /[:/@\s]/.test(config.host))) throw Error('请输入有效的 SMTP 主机与发件邮箱');
    if (config.enabled && id === 'sms' && (!/^AC[0-9a-f]{32}$/i.test(config.accountSid) || !/^\+[1-9]\d{6,14}$/.test(config.from))) throw Error('请输入有效的 Twilio SID 与国际格式发送号码');
    next.delivery = { ...next.delivery, [id]: config };
    for (const method of METHOD_CATALOG) if (method.delivery === id || id === 'mail' && ['email', 'username'].includes(method.key)) {
      next.methods[method.key] = { ...methodConfig(settings, method.key), revision: methodConfig(settings, method.key).revision + 1 };
    }
    return next;
  }
  const definition = METHOD_CATALOG.find(item => item.key === key);
  if (!definition) throw Error('Invalid method configuration');
  next.methods[key] = validateInput(definition, methodConfig(settings, key), input);
  if (key === 'email' && next.methods[key].enabled && next.methods[key].recoveryEnabled && !deliveryReady(next, 'mail')) throw Error('密码找回需要先开启邮件发送通道');
  if (next.methods[key].enabled && !methodReady(next, key)) throw Error('请先配置并开启所需的邮件或短信发送通道');
  if (key === 'email') next.methods.username = { ...methodConfig(next, 'username'), revision: methodConfig(next, 'username').revision + 1 };
  return next;
}
