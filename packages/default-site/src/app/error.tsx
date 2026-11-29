'use client';

import { publicSiteCopy } from '@mosaic-base/site-contract';
import { useSiteLanguage } from '@mosaic-base/site-kit/browser';
import { SiteButton, useSiteCopy } from '@mosaic-base/site-kit/ui';

export default function ErrorPage({ reset }: { reset: () => void }) {
  const language = useSiteLanguage();
  const copy = useSiteCopy();
  const index = language?.startsWith('zh') ? 1 : 0;
  return <section role="alert" className="site-container py-16 sm:py-24">
    <h1 className="site-title" lang={copy?.fallbackLocales?.['site.pageUnavailable']}>
      {copy?.['site.pageUnavailable'] ?? publicSiteCopy['site.pageUnavailable'][index]}
    </h1>
    <p className="site-lead mt-4" lang={copy?.fallbackLocales?.['site.pageUnavailableDetail']}>
      {copy?.['site.pageUnavailableDetail'] ?? publicSiteCopy['site.pageUnavailableDetail'][index]}
    </p>
    <SiteButton className="mt-7" type="button" onClick={reset}>{copy?.['site.retry'] ?? publicSiteCopy['site.retry'][index]}</SiteButton>
  </section>;
}
