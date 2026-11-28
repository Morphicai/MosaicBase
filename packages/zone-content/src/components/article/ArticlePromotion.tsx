import type { PublishedPromotion } from '@mosaic-base/client-sdk';
import { AppLink, RichTextContent } from '@mosaic-base/site-kit/ui';

export function ArticlePromotion({ promotion }: { promotion?: PublishedPromotion | null }) {
  if (!promotion) return null;
  return <aside className="mt-8 space-y-3 rounded-lg border p-5" lang={promotion.language} dir="auto">
    <h2 className="text-lg font-semibold">{promotion.title}</h2>
    <RichTextContent content={promotion.body} />
    {promotion.actionHref && promotion.actionLabel && <AppLink className="underline" href={promotion.actionHref}>{promotion.actionLabel}</AppLink>}
  </aside>;
}
