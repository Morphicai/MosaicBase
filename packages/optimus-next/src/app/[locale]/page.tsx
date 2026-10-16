import type { Metadata } from 'next';
import { FeatureGrid, Hero } from '../../components/marketing';
import { uiText } from '../../lib/ui-text';
import { localHref } from '../../lib/locale';
import { cmsText, resolvePortalText } from '../../lib/cms-text';
import { getDefaultLanguage, getEnabledSite, getLanguagesWithCopy, getSite } from '../../lib/public-content';
import { buildPageMetadata } from '../../lib/seo';
import { siteIcon } from '../../lib/site-icons';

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

/** home-highlights 是产品内置的固定三项，不在站点配置里——站点配置只管通用（站点名、logo、SEO、语言）。 */
const HIGHLIGHTS: { icon: string; title: { zh: string; en: string }; description: { zh: string; en: string } }[] = [
  {
    icon: 'FileText',
    title: { zh: '文章与多语言', en: 'Articles & languages' },
    description: { zh: '编辑正文、发布到两种语言；接口索引同步处理。', en: 'Draft content and publish in both languages; indexing follows.' },
  },
  {
    icon: 'Shield',
    title: { zh: '内容权限', en: 'Permissions' },
    description: { zh: '按角色管用户、见用户，秘密不泄漏。', en: 'Users and roles with scoped access; nothing sensitive leaks out.' },
  },
  {
    icon: 'Zap',
    title: { zh: '可自部署', en: 'Self-hostable' },
    description: { zh: '单容器直接起，默认内置本地存储，不依赖对象存储。', en: 'One container to get started; local storage by default, no OSS needed.' },
  },
];

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const [site, cms] = await Promise.all([getSite(locale), cmsText(locale)]);
  const isZh = locale.startsWith('zh');
  const portal = resolvePortalText(cms, uiText(locale));

  const features = HIGHLIGHTS.map((item, index) => {
    const Icon = siteIcon(item.icon as never);
    return {
      id: `highlight-${index}`,
      icon: <Icon className="w-12 h-12" />,
      title: isZh ? item.title.zh : item.title.en,
      description: isZh ? item.description.zh : item.description.en,
    };
  });

  return (
    <div className="min-h-screen bg-white">
      <Hero
        variant="centered"
        title={site.name}
        subtitle={site.description || undefined}
        ctaPrimaryText={uiText(locale).blog}
        ctaPrimaryHref={localHref('/blog', locale)}
        ctaSecondaryText={portal.viewDocs}
        ctaSecondaryHref={`/docs?locale=${isZh ? 'zh-CN' : 'en-US'}`}
      />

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
