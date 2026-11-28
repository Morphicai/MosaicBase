import type { Metadata } from 'next';
import { ArrowRight, ArrowUpRight, Layers3 } from 'lucide-react';
import { BRAND_NAME } from '@mosaic-base/brand';
import type { DynamicContentSDK, PublishedPromotion } from '@mosaic-base/client-sdk';
import { apiBaseUrl, fetchZoneNav, withPublicSdk } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { AppLink } from '@mosaic-base/site-kit/ui';
import { Card } from '../components/card';
import { Button } from '../components/site-controls';
import { getSitePresentation } from '../lib/request-locale';
import { homeCopyPreviewApi, homeCopyPreviewClient } from '../lib/home-copy-preview';

export function generateMetadata(): Metadata {
  return { alternates: { canonical: '/' } };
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
  return withPublicSdk('content.dynamic', sdk => read(sdk.withLanguage(language, { strict: true })));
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
  const locale = preference.supportedLocales.includes(preference.locale) ? preference.locale : undefined;
  const [blocks, nav, promotion] = await Promise.all([
    readHomeBlocks(locale).catch(() => null), fetchZoneNav(uiText(language)).catch(() => []), readPromotion(locale).catch(() => undefined),
  ]);
  const entries = nav.filter(item => item.href !== '/');
  const zh = language === 'zh-CN';
  const description = blocks?.heroSubtitle || site?.description || (entries.length
    ? zh ? '从下方选择一个入口，开始浏览。' : 'Choose a section below to get started.'
    : zh ? '欢迎访问本站。' : 'Welcome to the site.');
  const cta = { title: blocks?.ctaLabel, href: blocks?.ctaHref, image: blocks?.heroImage };

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6 sm:py-12">
      {!blocks && <p role="status" className="text-sm text-muted-foreground">{zh ? '首页内容暂时无法加载。' : 'Homepage content is temporarily unavailable.'}</p>}
      <section aria-labelledby="home-title">
        <Card className="relative isolate overflow-hidden px-6 py-10 sm:px-12 sm:py-14">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--site-wash),transparent_62%)]" />
          <span className="mb-6 flex size-11 items-center justify-center rounded-xl border border-border bg-card text-primary shadow-xs">
            <Layers3 aria-hidden="true" className="size-5" />
          </span>
          <h1 id="home-title" dir="auto" className="max-w-3xl break-words text-4xl font-semibold tracking-tight sm:text-5xl">{blocks?.heroTitle || site?.name || BRAND_NAME}</h1>
          <p dir="auto" className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">{description}</p>
          {cta.title && cta.href && (
            <div className="mt-7"><Button asChild><AppLink href={cta.href}>{cta.title}<ArrowRight aria-hidden="true" /></AppLink></Button></div>
          )}
          {cta.image && <img src={cta.image} alt="" className="mt-7 max-h-96 w-full rounded-xl object-cover" />}
        </Card>
      </section>
      {entries.length > 0 && <section aria-labelledby="site-entries" className="space-y-4">
        <h2 id="site-entries" className="text-lg font-semibold tracking-tight">{zh ? '探索站点' : 'Explore the site'}</h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map(item => <li key={item.href}>
            <AppLink href={item.href} className="group block rounded-xl">
              <Card className="flex-row items-center justify-between gap-4 px-5 py-4 group-hover:border-primary/35 group-hover:bg-muted">
                <span className="min-w-0 truncate text-sm font-medium">{item.label}</span>
                <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </Card>
            </AppLink>
          </li>)}
        </ul>
      </section>}
      {promotion === undefined && <p role="status" className="text-sm text-muted-foreground">{zh ? '推广说明暂时无法加载。' : 'The promotion is temporarily unavailable.'}</p>}
      {promotion && <Card className="space-y-3 px-6 py-7" lang={promotion.language} dir="auto">
        <h2 className="text-lg font-semibold">{promotion.title}</h2>
        <div className="rich-text-content" dangerouslySetInnerHTML={{ __html: promotion.body }} />
        {promotion.actionHref && promotion.actionLabel && <Button asChild><AppLink href={promotion.actionHref}>{promotion.actionLabel}</AppLink></Button>}
      </Card>}
      {blocks?.introHtml && (
        <Card className="px-6 py-7 sm:px-8">
          <section className="rich-text-content" dangerouslySetInnerHTML={{ __html: blocks.introHtml }} />
        </Card>
      )}
      {blocks && blocks.highlights.length > 0 && (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {blocks.highlights.map((item, index) => (
            <Card key={index} className="p-6">
            {item.title && <h2 dir="auto" className="font-semibold">{item.title}</h2>}
            {item.description && <p dir="auto" className="text-sm text-muted-foreground">{item.description}</p>}
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
