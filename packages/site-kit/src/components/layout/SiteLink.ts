import type { AnchorHTMLAttributes, ComponentType, Ref } from 'react';

export type SiteLink = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  ref?: Ref<HTMLAnchorElement>;
}>;
