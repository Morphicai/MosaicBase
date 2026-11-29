import { headers } from 'next/headers';
import { publicSiteText } from '@mosaic-base/site-kit/server';
import { AppLink, SiteButton } from '@mosaic-base/site-kit/ui';
import { blogPreference } from '../lib/blog';

export default async function NotFound() {
  const language = (await headers()).get('x-mosaic-locale') || (await blogPreference()).locale;
  const copy = await publicSiteText(language);
  return <section className="site-container py-16 sm:py-24">
    <p className="mb-3 text-sm font-semibold tabular-nums text-muted-foreground">404</p>
    <h1 className="site-title" lang={copy.fallbackLocales?.['site.pageNotFound']}>{copy['site.pageNotFound']}</h1>
    <p className="site-lead mt-4" lang={copy.fallbackLocales?.['site.pageNotFoundDetail']}>{copy['site.pageNotFoundDetail']}</p>
    <SiteButton asChild className="mt-7"><AppLink href="/">{copy['auth.back']}</AppLink></SiteButton>
  </section>;
}
