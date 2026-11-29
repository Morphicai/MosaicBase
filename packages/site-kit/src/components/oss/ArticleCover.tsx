'use client';

import { useEffect, useRef, useState } from 'react';
import { OssImage } from './OssImage';

export function ArticleCover({ source, toneKey, className, priority = false }: {
  source?: string | null;
  /** A stable article or category key keeps the cover tint consistent. */
  toneKey: string;
  className?: string;
  priority?: boolean;
}) {
  const [failedSource, setFailedSource] = useState<string>();
  const cover = useRef<HTMLDivElement>(null);
  const url = source?.trim();
  const hasImage = url && url !== failedSource;
  const tone = Array.from(toneKey).reduce((sum, character) => sum + (character.codePointAt(0) ?? 0), 0) % 3;

  useEffect(() => {
    const image = cover.current?.querySelector('img');
    if (image?.complete && image.naturalWidth === 0) setFailedSource(url);
  }, [url]);

  return <div ref={cover} className={['site-article-cover', className].filter(Boolean).join(' ')} aria-hidden="true" data-tone={tone}>
    {hasImage ? <OssImage key={url} src={url} alt="" className="site-article-cover-image" fallbackSrc=""
      loading={priority ? 'eager' : 'lazy'} decoding="async" onError={() => setFailedSource(url)} />
      : <div className="site-article-cover-placeholder"><span className="site-article-cover-sheet" /></div>}
  </div>;
}
