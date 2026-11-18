import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { getChromeSite, readSiteLocale } from '@mosaic-base/site-kit/server';

export const getSitePresentation = cache(async () => {
  const preference = await readSiteLocale(await headers());
  const enabled = preference.supportedLocales.includes(preference.locale);
  const site = await getChromeSite(enabled ? preference.locale : undefined);
  const language = preference.locale.startsWith('zh') ? 'zh-CN' : 'en-US';
  return { preference, site, language };
});
