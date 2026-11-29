import type { PublicSiteCopy, ResolvedSiteConfig } from '@mosaic-base/site-contract';
import type { NavItem } from '../../lib/nav';
import { AppLink } from '../AppLink';

export default function SiteFooter({ site, nav = [], copy }: {
  site: ResolvedSiteConfig | null;
  nav?: readonly NavItem[];
  copy?: PublicSiteCopy;
}) {
  if (!site) return null;
  const links = nav.filter(link => link.href !== '/');

  return <footer className="site-footer">
    <div className="site-container site-footer-inner">
      <AppLink href="/" lang={site.language}><bdi>© {new Date().getFullYear()} {site.name}</bdi></AppLink>
      {copy && links.length > 0 && <nav aria-label={copy['nav.links']} lang={copy.fallbackLocales?.['nav.links']}>
        <ul>{links.map(link => <li key={link.href}>
          <AppLink href={link.href} lang={link.labelLocale}><bdi>{link.label}</bdi></AppLink>
        </li>)}</ul>
      </nav>}
    </div>
  </footer>;
}
