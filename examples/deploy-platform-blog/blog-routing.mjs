export const neutralScope = 'mosaic-blog-public-pages';
export const legacyScope = 'mosaic-blog-pages';

export function isArticleId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
}

export function parseBlogPage(path) {
  const neutral = /^\/blog(?:\/([^/]+))?\/?$/.exec(path);
  if (neutral && (!neutral[1] || isArticleId(neutral[1]))) {
    return { neutral: true, basePath: '/blog', id: neutral[1], scope: neutralScope };
  }
  const legacy = /^\/(zh-CN|en-US)\/blog(?:\/([^/]+))?\/?$/.exec(path);
  return legacy ? { neutral: false, basePath: '/' + legacy[1] + '/blog', language: legacy[1], slug: legacy[2], scope: legacyScope } : null;
}

export function contentLanguage(preference) {
  const { supportedLocales, locale, fallbackLocale } = preference;
  return supportedLocales.includes(locale) ? locale
    : supportedLocales.includes(fallbackLocale) ? fallbackLocale : supportedLocales[0];
}

export async function resolveNeutralArticle(sdk, id, preference, categoryCode) {
  const preferred = contentLanguage(preference);
  const languages = [...new Set([preferred, ...preference.supportedLocales])];
  for (const language of languages) {
    const anchor = await sdk.getById(id, language);
    if (!anchor) continue;
    if (anchor.category?.code !== categoryCode) return null;
    const peer = preferred && anchor.translations?.find(item => item.language === preferred);
    if (anchor.language !== preferred && peer) {
      const translation = await sdk.getBySlug(peer.slug, peer.language);
      if (translation?.category?.code === categoryCode && translation.language === peer.language) return translation;
    }
    return anchor;
  }
  return null;
}
