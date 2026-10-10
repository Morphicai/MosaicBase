import type { Metadata } from 'next';
import { FeatureGrid, Hero } from '../../components/marketing';
import { uiText } from '../../lib/ui-text';
import { localHref } from '../../lib/locale';
import { getDefaultLanguage, getEnabledSite, getLanguagesWithCopy, getSite } from '../../lib/public-content';
import { buildPageMetadata } from '../../lib/seo';
import { siteIcon } from '../../lib/site-icons';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // 语言没启用：布局会 notFound()，这里不要先抛出（见 getEnabledSite）。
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

/**
 * 首页：Hero 与功能卡片都取自当前语言的站点配置（`home`），页面里不再写死任何文案、
 * 统计或功能清单。没有可信数据来源的数字不出现；站点配置读不到时 `getSite` 抛出，
 * 由 `app/error.tsx` 给出明确的故障反馈，而不是回退到写死的内容充当真实内容。
 */
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { home } = await getSite(locale);

  const features = home.highlights.map((highlight, index) => {
    const Icon = siteIcon(highlight.icon);
    return {
      id: `highlight-${index}`,
      icon: <Icon className="w-12 h-12" />,
      title: highlight.title,
      description: highlight.description,
    };
  });

  return (
    <div className="min-h-screen bg-white">
      <Hero
        variant="centered"
        eyebrow={home.eyebrow || undefined}
        title={home.title}
        subtitle={home.description || undefined}
        ctaPrimaryText={home.action.label}
        ctaPrimaryHref={localHref(home.action.href, locale)}
        // 文档是站点的固定入口，首页主视觉保留它；运营者若已把主按钮指向文档就不再重复。
        {...(home.action.href === '/docs' ? {} : { ctaSecondaryText: uiText(locale).viewDocs, ctaSecondaryHref: '/docs' })}
      />

      {home.imageUrl && (
        <section className="pb-8 -mt-8 bg-white">
          <div className="max-w-5xl mx-auto px-6 sm:px-8 lg:px-12">
            {/* eslint-disable-next-line @next/next/no-img-element -- 站点配置给的是任意已登记媒体的地址 */}
            <img src={home.imageUrl} alt="" className="w-full rounded-2xl shadow-xl" />
          </div>
        </section>
      )}

      {features.length > 0 && (
        <section className="py-24 sm:py-32 bg-white">
          <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12">
            <FeatureGrid features={features} columns={3} variant="card" />
          </div>
        </section>
      )}
    </div>
  );
}
