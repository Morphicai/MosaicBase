import type { Metadata } from 'next';
import { ArrowRight, ArrowUpRight, Layers3 } from 'lucide-react';
import { BRAND_NAME } from '@mosaic-base/brand';
import { fetchZoneNav, withPublicSdk } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { AppLink } from '@mosaic-base/site-kit/ui';
import { Card } from '../components/card';
import { Button } from '../components/site-controls';
import { getSitePresentation } from '../lib/request-locale';

export function generateMetadata(): Metadata {
  return { alternates: { canonical: '/' } };
}

async function readHomeBlocks() {
  return withPublicSdk('content.dynamic', async sdk => {
    const [heroTitle, heroSubtitle, ctaLabel, ctaHref, introHtml, highlights] = await Promise.all([
      sdk.getText('home.hero.title', ''),
      sdk.getText('home.hero.subtitle', ''),
      sdk.getText('home.hero.ctaLabel', ''),
      sdk.getText('home.hero.ctaHref', ''),
      sdk.getHTML('home.intro.html', ''),
      Promise.all([1, 2, 3, 4].map(async index => {
        const [title, description] = await Promise.all([
          sdk.getText(`home.highlights.${index}.title`, ''),
          sdk.getText(`home.highlights.${index}.description`, ''),
        ]);
        return { title, description };
      })),
    ]);
    return { heroTitle, heroSubtitle, ctaLabel, ctaHref, introHtml, highlights: highlights.filter(item => item.title || item.description) };
  });
}

export default async function HomePage() {
  const [{ site, language }, blocks] = await Promise.all([getSitePresentation(), readHomeBlocks().catch(() => null)]);
  const nav = await fetchZoneNav(uiText(language)).catch(() => []);
  const entries = nav.filter(item => item.href !== '/');
  const zh = language === 'zh-CN';
  const description = blocks?.heroSubtitle || site?.description || (entries.length
    ? zh ? '从下方选择一个入口，开始浏览。' : 'Choose a section below to get started.'
    : zh ? '欢迎访问本站。' : 'Welcome to the site.');

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6 sm:py-12">
      <section aria-labelledby="home-title">
        <Card className="relative isolate overflow-hidden px-6 py-10 sm:px-12 sm:py-14">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--site-wash),transparent_62%)]" />
          <span className="mb-6 flex size-11 items-center justify-center rounded-xl border border-border bg-card text-primary shadow-xs">
            <Layers3 aria-hidden="true" className="size-5" />
          </span>
          <h1 id="home-title" className="max-w-3xl break-words text-4xl font-semibold tracking-tight sm:text-5xl">{blocks?.heroTitle || site?.name || BRAND_NAME}</h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">{description}</p>
          {blocks?.ctaLabel && blocks.ctaHref && (
            <div className="mt-7"><Button asChild><AppLink href={blocks.ctaHref}>{blocks.ctaLabel}<ArrowRight aria-hidden="true" /></AppLink></Button></div>
          )}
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
      {blocks?.introHtml && (
        <Card className="px-6 py-7 sm:px-8">
          <section className="rich-text-content" dangerouslySetInnerHTML={{ __html: blocks.introHtml }} />
        </Card>
      )}
      {blocks && blocks.highlights.length > 0 && (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {blocks.highlights.map((item, index) => (
            <Card key={index} className="p-6">
              {item.title && <h2 className="font-semibold">{item.title}</h2>}
              {item.description && <p className="text-sm text-muted-foreground">{item.description}</p>}
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
