/** Stable cross-provider identifiers. A slug means the login identity, not the provider instance. */
export const STANDARD_AUTH_METHOD_SLUGS = [
  'google', 'microsoft', 'apple', 'github', 'facebook', 'discord', 'kakao', 'linkedin', 'twitter',
  'wechat', 'slack', 'workos', 'keycloak', 'bitbucket', 'gitlab', 'notion', 'spotify', 'zoom',
  'tiktok', 'line', 'twitch', 'reddit', 'passkey',
  'email', 'phone', 'username-password', 'anonymous', 'oidc', 'saml', 'custom',
] as const;

export type StandardAuthMethodSlug = typeof STANDARD_AUTH_METHOD_SLUGS[number];
export type AuthMethodSlug = StandardAuthMethodSlug | (string & {});
/** Public image metadata only. Never executable SVG markup or provider credentials. */
export interface AuthMethodLogo { url: string; darkUrl?: string }

export function assertAuthMethodLogo(value: unknown): asserts value is AuthMethodLogo {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['url', 'darkUrl'].includes(key))) throw new Error('Invalid auth method logo');
  const logo = value as AuthMethodLogo;
  for (const src of [logo.url, ...(logo.darkUrl === undefined ? [] : [logo.darkUrl])]) {
    if (typeof src !== 'string' || !src || src.length > 2048 || /[\\\s?#]/.test(src)) throw new Error('Invalid auth method logo URL');
    if (src.startsWith('/') && !src.startsWith('//')) continue;
    let parsed: URL;
    try { parsed = new URL(src); } catch { throw new Error('Invalid auth method logo URL'); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) throw new Error('Invalid auth method logo URL');
  }
}
export const STANDARD_AUTH_METHOD_ICONS: Record<StandardAuthMethodSlug, string> = Object.fromEntries(
  STANDARD_AUTH_METHOD_SLUGS.map(slug => [slug, slug]),
) as Record<StandardAuthMethodSlug, string>;

export function isAuthMethodSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
}

export function assertAuthMethodIdentity(value: { slug: unknown; name: unknown; icon: unknown; logo?: unknown }): void {
  if (!isAuthMethodSlug(value.slug) || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 100 ||
      !isAuthMethodSlug(value.icon)) throw new Error('Invalid auth method identity');
  if (value.logo !== undefined) assertAuthMethodLogo(value.logo);
}
