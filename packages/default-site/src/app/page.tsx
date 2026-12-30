import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ArrowRight } from 'lucide-react';
import { BRAND_NAME } from '@mosaic-base/brand';
import type { DynamicContentSDK, PublishedPromotion } from '@mosaic-base/client-sdk';
import { apiBaseUrl, fetchZoneNav, publicSiteText, readPortalMount, withPublicSdk } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { AppLink, ArticleCover, OssImage, RichTextContent, SiteButton as Button, SiteText } from '@mosaic-base/site-kit/ui';
import { readHomePublications } from '../lib/home-publications';
import { getSitePresentation } from '../lib/request-locale';
import { homeCopyPreviewApi, homeCopyPreviewClient } from '../lib/home-copy-preview';

export async function generateMetadata(): Promise<Metadata> {
  const mount = readPortalMount(await headers());
  return { alternates: { canonical: mount ? mount.origin + '/' : '/' } };
}

async function readHomeBlocks(language?: string) {
  async function read(sdk: Pick<DynamicContentSDK, 'query'>, plainTextOnly = false) {
    const entries = new Map((await sdk.query({})).map(item => [item.key, item]));
    function value(key: string, type: 'text' | 'url' | 'image' | 'html' = 'text') {
      const item = entries.get(key);
      return item?.type === type && typeof item.value === 'string' ? item.value : '';
    }
    return {
      heroTitle: value('home.hero.title'),
      heroSubtitle: value('home.hero.subtitle'),
      ctaLabel: value('home.hero.ctaLabel'),
      ctaHref: plainTextOnly ? '' : value('home.hero.ctaHref', 'url'),
      heroImage: plainTextOnly ? '' : value('home.hero.image', 'image'),
      introHtml: plainTextOnly ? '' : value('home.intro.html', 'html'),
      highlights: [1, 2, 3, 4].map(index => ({
        title: value(`home.highlights.${index}.title`),
        description: value(`home.highlights.${index}.description`),
      })).filter(item => item.title || item.description),
    };
  }
  const preview = homeCopyPreviewApi();
  if (preview) return read(homeCopyPreviewClient(preview).dynamicContent.withLanguage(language, { strict: true }), true);
  return withPublicSdk('mosaic.content.dynamic', sdk => read(sdk.withLanguage(language, { strict: true })));
}

async function readPromotion(language?: string): Promise<PublishedPromotion | null> {
  const query = language ? `?language=${encodeURIComponent(language)}` : '';
  const response = await fetch(apiBaseUrl() + '/public/content/promotions/home' + query, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Homepage promotion unavailable');
  const result = await response.json();
  if (result.code !== 200) throw new Error('Homepage promotion unavailable');
  return result.data || null;
}

export default async function HomePage() {
  const { site, language, preference } = await getSitePresentation();
  const copy = await publicSiteText(language);
  const locale = preference.supportedLocales.includes(preference.locale) ? preference.locale : undefined;
  const mount = readPortalMount(await headers());
  const navRequest = fetchZoneNav(uiText(language), copy, language, mount?.origin).catch(() => []);
  const [blocks, nav, promotion, latest] = await Promise.all([
    readHomeBlocks(locale).catch(() => null),
    navRequest,
    readPromotion(locale).catch(() => undefined),
    navRequest.then(entries => readHomePublications(entries, language, mount?.origin ?? site?.publicUrl)),
  ]);
  const entries = nav.filter(item => item.href !== '/');
  const primaryEntry = entries.find(item => item.publication === 'article') ?? entries[0];
  const action = blocks?.ctaLabel && blocks.ctaHref ? { label: blocks.ctaLabel, href: blocks.ctaHref } : primaryEntry;
  const dateFormat = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
  const subtitle = blocks?.heroSubtitle || site?.description || copy['home.welcome'];

  return <div className="site-container home-page">
    <section className="home-hero" data-media={Boolean(blocks?.heroImage)} aria-labelledby="home-title">
      <div>
        <h1 id="home-title" className="site-title" lang={blocks?.heroTitle ? language : site?.language}><bdi>{blocks?.heroTitle || site?.name || BRAND_NAME}</bdi></h1>
        <p className="site-lead mt-5" lang={blocks?.heroSubtitle ? language : site?.description ? site.language : undefined}><bdi>{subtitle}</bdi></p>
        {action && <Button asChild className="site-primary-action mt-7"><AppLink href={action.href}>{action.label}<ArrowRight aria-hidden className="rtl:rotate-180" /></AppLink></Button>}
      </div>
      {blocks?.heroImage && <OssImage src={blocks.heroImage} alt="" className="home-hero-media" fallbackSrc="" loading="eager" />}
    </section>
    {!blocks && <HomeNotice title={copy['home.introUnavailable']} retry={copy['site.retry']} />}
    {(latest.items.length > 0 || latest.unavailable) && <section className="home-section" aria-labelledby="home-latest">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="home-latest"><SiteText copy={copy} label="home.latest" /></h2>
        {latest.items.length > 0 && latest.href && <AppLink href={latest.href} className="text-sm font-medium underline-offset-4 hover:underline"><SiteText copy={copy} label="home.viewSection" /></AppLink>}
      </div>
      {latest.items.length > 0 && <ul className="home-latest">
        {latest.items.map(item => {
          const source = item.coverImages?.[0] || item.coverImage;
          const date = item.publishedAt && new Date(item.publishedAt);
          return <li key={item.id}>
            <AppLink href={item.href} className="home-story">
              <ArticleCover source={source} toneKey={item.category?.code || item.id} />
              <div className="home-story-meta">
                {item.category?.name && <bdi>{item.category.name}</bdi>}
                {date && Number.isFinite(date.valueOf()) && <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time>}
              </div>
              <h3 lang={item.language}><bdi>{item.title}</bdi></h3>
            </AppLink>
          </li>;
        })}
      </ul>}
      {latest.unavailable && <HomeNotice title={copy['home.latestUnavailable']} retry={copy['site.retry']} />}
    </section>}
    {promotion === undefined && <HomeNotice title={copy['home.promotionUnavailable']} retry={copy['site.retry']} />}
    {promotion && <section className="home-section home-promotion" lang={promotion.language} dir="auto">
      <h2>{promotion.title}</h2>
      <RichTextContent className="max-w-2xl" content={promotion.body} />
      {promotion.actionHref && promotion.actionLabel && <Button asChild variant="outline"><AppLink href={promotion.actionHref}>{promotion.actionLabel}</AppLink></Button>}
    </section>}
    {blocks?.introHtml && <section className="home-section">
      <RichTextContent className="max-w-3xl" content={blocks.introHtml} />
    </section>}
    {blocks && blocks.highlights.length > 0 && <div className="home-section grid grid-cols-1 gap-x-10 gap-y-6 sm:grid-cols-2">
      {blocks.highlights.map((item, index) => <section key={index}>
        {item.title && <h2 dir="auto">{item.title}</h2>}
        {item.description && <p dir="auto" className="mt-2 text-muted-foreground">{item.description}</p>}
      </section>)}
    </div>}
  </div>;
}

function HomeNotice({ title, retry }: { title: string; retry: string }) {
  return <p role="status" className="my-4 flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
    {title}
    <a href="/" className="font-medium text-foreground underline underline-offset-4">{retry}</a>
  </p>;
}
