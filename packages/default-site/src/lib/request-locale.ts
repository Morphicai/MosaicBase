import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { getChromeSite, readSiteLocale } from '@mosaic-base/site-kit/server';
import { fallbackLocale, readRequestLocale } from '@mosaic-base/shell/bootstrap';
import { homeCopyPreviewApi, homeCopyPreviewClient } from './home-copy-preview';

export const getSitePresentation = cache(async () => {
  const request = await headers();
  const preview = homeCopyPreviewApi();
  const preference = preview
    ? await readRequestLocale({ apiBaseUrl: preview, headers: request }).catch(() => fallbackLocale())
    : await readSiteLocale(request);
  const enabled = preference.supportedLocales.includes(preference.locale);
  const locale = enabled ? preference.locale : undefined;
  const site = preview
    ? await homeCopyPreviewClient(preview).site.getConfig(locale).catch(() => null)
    : await getChromeSite(locale);
  const language = preference.locale.startsWith('zh') ? 'zh-CN' : 'en-US';
  return { preference, site, language };
});
