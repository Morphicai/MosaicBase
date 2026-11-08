import type { Metadata } from 'next';
import Link from 'next/link';
import { buildPageMetadata, getDefaultLanguage, getEnabledSite, getLanguagesWithCopy, withPublicSdk } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // 语言没启用：布局会 notFound()，这里不要先抛出（见 getEnabledSite）.
  const site = await getEnabledSite(locale);
  if (!site) return {};
  const languages = (await getLanguagesWithCopy(site.enabledLanguages)).map((language) => ({ language, path: '/' }));
  return buildPageMetadata({
    site,
    locale,
    path: '/',
    languages: site.copyMissing ? [] : languages,
    defaultLanguage: await getDefaultLanguage(),
  });
}

interface HomeBlocks {
  heroTitle: string;
  heroSubtitle: string;
  ctaLabel: string;
  ctaHref: string;
  introHtml: string;
  highlights: Array<{ title: string; description: string }>;
}

/**
 * 壳兜底首页渲染器(spec: c-end-page-namespace)。
 *
 * 首页不再是编译内置的营销页:内容全部来自站点配置与动态词条(home.* 键),
 * 后台改词条即改首页,零重编译。未配置词条时给引导态,提示去后台配置——
 * 部署者也可以注册 `/` 精确条目让业务镜像整页接管首页,那就不走这里。
 */
async function readHomeBlocks(): Promise<HomeBlocks> {
  const [heroTitle, heroSubtitle, ctaLabel, ctaHref, introHtml] = await withPublicSdk('content.dynamic', async (sdk) =>
    Promise.all([
      sdk.getText('home.hero.title', ''),
      sdk.getText('home.hero.subtitle', ''),
      sdk.getText('home.hero.ctaLabel', ''),
      sdk.getText('home.hero.ctaHref', ''),
      sdk.getHTML('home.intro.html', ''),
    ]),
  );
  const highlights = await withPublicSdk('content.dynamic', async (sdk) =>
    Promise.all(
      [1, 2, 3, 4].map(async (index) => ({
        title: await sdk.getText(`home.highlights.${index}.title`, ''),
        description: await sdk.getText(`home.highlights.${index}.description`, ''),
      })),
    ),
  );
  return {
    heroTitle: heroTitle || '',
    heroSubtitle: heroSubtitle || '',
    ctaLabel: ctaLabel || '',
    ctaHref: ctaHref || '',
    introHtml: introHtml || '',
    highlights: highlights.filter((item) => item.title || item.description),
  };
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const site = await getEnabledSite(locale);
  if (!site) return null;
  const text = uiText(locale);
  const blocks = await readHomeBlocks().catch(() => null);
  const empty = !blocks || (!blocks.heroTitle && !blocks.introHtml && blocks.highlights.length === 0);

  return (
    <div className="mx-auto max-w-5xl px-4 py-16 space-y-12">
      <section className="text-center space-y-4">
        <h1 className="text-4xl font-bold tracking-tight">{blocks?.heroTitle || site.name}</h1>
        {blocks?.heroSubtitle && <p className="text-xl text-muted-foreground">{blocks.heroSubtitle}</p>}
        {blocks?.ctaLabel && blocks.ctaHref && (
          <p>
            <Link href={blocks.ctaHref} className="inline-flex items-center rounded-md bg-primary px-6 py-3 text-primary-foreground">
              {blocks.ctaLabel}
            </Link>
          </p>
        )}
      </section>
      {blocks?.introHtml && (
        <section className="prose prose-neutral dark:prose-invert mx-auto" dangerouslySetInnerHTML={{ __html: blocks.introHtml }} />
      )}
      {blocks && blocks.highlights.length > 0 && (
        <section className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {blocks.highlights.map((item, index) => (
            <div key={index} className="rounded-lg border p-6 space-y-2">
              <h2 className="text-lg font-semibold">{item.title}</h2>
              <p className="text-muted-foreground">{item.description}</p>
            </div>
          ))}
        </section>
      )}
      {empty && (
        <section className="rounded-lg border border-dashed p-10 text-center space-y-3">
          <p className="text-muted-foreground">{text.homeEmptyHint}</p>
          <p className="text-sm text-muted-foreground">{text.homeEmptyKeysHint}</p>
        </section>
      )}
    </div>
  );
}
