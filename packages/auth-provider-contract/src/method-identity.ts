/** Stable cross-provider identifiers. A slug means the login identity, not the provider instance. */
export const STANDARD_AUTH_METHOD_SLUGS = [
  'google', 'microsoft', 'apple', 'github', 'facebook', 'discord', 'kakao', 'linkedin', 'twitter',
  'wechat', 'slack', 'workos', 'keycloak', 'bitbucket', 'gitlab', 'notion', 'spotify', 'zoom',
  'tiktok', 'line', 'twitch', 'reddit', 'passkey',
  'email', 'phone', 'username-password', 'anonymous', 'oidc', 'saml', 'custom',
] as const;

export type StandardAuthMethodSlug = typeof STANDARD_AUTH_METHOD_SLUGS[number];
export type AuthMethodSlug = StandardAuthMethodSlug | (string & {});
export const STANDARD_AUTH_METHOD_ICONS: Record<StandardAuthMethodSlug, string> = Object.fromEntries(
  STANDARD_AUTH_METHOD_SLUGS.map(slug => [slug, slug]),
) as Record<StandardAuthMethodSlug, string>;

export function isAuthMethodSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
}

export function assertAuthMethodIdentity(value: { slug: unknown; name: unknown; icon: unknown }): void {
  if (!isAuthMethodSlug(value.slug) || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 100 ||
      !isAuthMethodSlug(value.icon)) throw new Error('Invalid auth method identity');
}
