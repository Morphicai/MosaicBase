import type { ComponentProps } from 'react';
import { AppLink } from '../AppLink';
import SiteFooterView from './SiteFooterView';

export default function SiteFooter(props: Omit<ComponentProps<typeof SiteFooterView>, 'Link'>) {
  return <SiteFooterView {...props} Link={AppLink} />;
}
