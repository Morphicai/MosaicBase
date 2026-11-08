'use client';

import { usePathname } from 'next/navigation';
import { languageFromPathname } from '@mosaic-base/site-kit';

/**
 * 页面渲染失败的反馈（典型原因：内容服务不可用）。
 *
 * 这里不能取站点配置——站点配置读不到正是它出现的主要原因——所以文案是内置的，
 * 只区分中文与其他。不回退到任何写死的"页面内容"：故障就是故障，明确告诉访客。
 * 公开错误不暴露调用栈或异常信息，只给 `digest`，方便对照服务端日志排查。
 */
const COPY = {
  zh: {
    title: '内容暂时无法显示',
    body: '内容服务暂时不可用，请稍后重试。',
    retry: '重试',
    reference: '排查编号',
  },
  en: {
    title: 'This content is unavailable right now',
    body: 'The content service cannot be reached at the moment. Please try again shortly.',
    retry: 'Try again',
    reference: 'Reference',
  },
} as const;

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const language = languageFromPathname(usePathname() ?? '');
  const copy = language?.startsWith('zh') ? COPY.zh : COPY.en;

  return (
    <div className="min-h-screen flex items-center justify-center px-6" role="alert">
      <div className="max-w-lg w-full text-center">
        <h1 className="text-3xl font-semibold text-neutral-900 mb-3">{copy.title}</h1>
        <p className="text-neutral-600 mb-8">{copy.body}</p>
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex items-center px-6 py-3 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg transition-colors"
        >
          {copy.retry}
        </button>
        {error.digest && (
          <p className="mt-6 text-xs text-neutral-400">
            {copy.reference}: {error.digest}
          </p>
        )}
      </div>
    </div>
  );
}
