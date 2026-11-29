'use client';

import { ChevronDown, Menu } from 'lucide-react';
import { DropdownMenu, NavigationMenu } from 'radix-ui';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import type { NavItem } from '../../lib/nav';
import { AppLink } from '../AppLink';
import { SiteButton, menuContentClass, menuItemClass } from './SiteButton';
import { SiteText } from './SiteText';

export function SiteNavigation({ nav, pathname, copy }: {
  nav: readonly NavItem[];
  pathname: string | null;
  copy: PublicSiteCopy;
}) {
  if (!nav.length) return null;
  const current = (href: string) => pathname === href ? 'page' as const
    : href !== '/' && pathname?.startsWith(href + '/') ? 'location' as const : undefined;
  const publications = nav.filter(link => link.publication);
  const grouped = publications.length > 1;
  const standalone = grouped ? nav.filter(link => !link.publication) : nav;

  return <>
    <NavigationMenu.Root aria-label={copy['nav.site']} className="site-desktop-nav">
      <NavigationMenu.List className="site-nav-list">
        {grouped && <NavigationMenu.Item>
          <NavigationMenu.Trigger className="site-nav-link" data-current={publications.some(link => current(link.href)) || undefined}>
            <SiteText copy={copy} label="nav.publications" /><ChevronDown size={14} aria-hidden />
          </NavigationMenu.Trigger>
          <NavigationMenu.Content>
            <ul className="site-container site-nav-panel">
              {publications.map(link => <li key={link.href}>
                <NavigationMenu.Link asChild>
                  <AppLink href={link.href} lang={link.labelLocale} aria-label={link.label} aria-current={current(link.href)} className="site-nav-panel-link"
                    aria-describedby={link.publication && `site-nav-description-${link.publication}`}>
                    <bdi>{link.label}</bdi>
                    {link.publication && <span id={`site-nav-description-${link.publication}`} className="site-nav-panel-description">
                      <SiteText copy={copy} label={`section.${link.publication}.description`} />
                    </span>}
                  </AppLink>
                </NavigationMenu.Link>
              </li>)}
            </ul>
          </NavigationMenu.Content>
        </NavigationMenu.Item>}
        {standalone.map(link => <NavigationMenu.Item key={link.href}>
          <NavigationMenu.Link asChild>
            <AppLink href={link.href} lang={link.labelLocale} aria-current={current(link.href)} className="site-nav-link"><bdi>{link.label}</bdi></AppLink>
          </NavigationMenu.Link>
        </NavigationMenu.Item>)}
      </NavigationMenu.List>
      <NavigationMenu.Viewport className="site-nav-viewport" />
    </NavigationMenu.Root>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <SiteButton type="button" variant="ghost" className="size-9 rounded-full px-0 lg:hidden" aria-label={copy['nav.openMenu']}><Menu aria-hidden /></SiteButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
          {nav.map(link => <DropdownMenu.Item asChild key={link.href} className={menuItemClass}>
            <AppLink href={link.href} lang={link.labelLocale} aria-current={current(link.href)}><bdi>{link.label}</bdi></AppLink>
          </DropdownMenu.Item>)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  </>;
}
