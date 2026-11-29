import type { PublicSiteCopy, PublicSiteCopyKey } from '@mosaic-base/site-contract';

export function SiteText({ copy, label }: { copy: PublicSiteCopy; label: PublicSiteCopyKey }) {
  return <bdi lang={copy.fallbackLocales?.[label]}>{copy[label]}</bdi>;
}
