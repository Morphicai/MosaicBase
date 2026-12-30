import type { PublicSiteCopy, ResolvedSiteConfig } from '@mosaic-base/site-contract';
import type { NavItem } from '../../lib/nav';
import type { SiteLink } from './SiteLink';

export default function SiteFooterView({ site, homeHref = "/", nav = [], copy, Link, fallbackName }: {
  homeHref?: string | null;
  site: ResolvedSiteConfig | null;
  nav?: readonly NavItem[];
  copy?: PublicSiteCopy;
  Link: SiteLink;
  fallbackName?: string;
}) {
  const name = site?.name ?? fallbackName;
  if (!name) return null;
  const links = nav.filter(link => link.href !== '/');

  const copyright = <bdi>© {new Date().getFullYear()} {name}</bdi>;

  return <footer className="site-footer">
    <div className="site-container site-footer-inner">
      {homeHref
        ? <Link href={homeHref} lang={site?.language}>{copyright}</Link>
        : <span lang={site?.language}>{copyright}</span>}
      {copy && links.length > 0 && <nav aria-label={copy['nav.links']} lang={copy.fallbackLocales?.['nav.links']}>
        <ul>{links.map(link => <li key={link.href}>
          <Link href={link.href} lang={link.labelLocale}><bdi>{link.label}</bdi></Link>
        </li>)}</ul>
      </nav>}
    </div>
  </footer>;
}
