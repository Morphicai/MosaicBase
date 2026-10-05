/**
 * 页面骨架里的少量固定文案（空状态、翻页、返回链接）。
 *
 * 这些不是运营内容，站点配置里也没有承载它们的字段：给每个语言都开字段会把契约撑大，
 * 而它们只有寥寥几个词。所以内置中文与英文两套；站点启用了其他语言时回退到英文，
 * 不在页面上混入另一种语言的随机文案。运营者能改的文案（站点名、导航、首页）
 * 始终来自站点配置。
 */
export interface UiText {
  blog: string;
  emptyArticles: string;
  previous: string;
  next: string;
  backToBlog: string;
  /** "第 2 / 5 页" */
  pageOf: (page: number, total: number) => string;
}

const ZH: UiText = {
  blog: '博客',
  emptyArticles: '这个语言下还没有文章。',
  previous: '上一页',
  next: '下一页',
  backToBlog: '返回博客',
  pageOf: (page, total) => `第 ${page} / ${total} 页`,
};

const EN: UiText = {
  blog: 'Blog',
  emptyArticles: 'There are no articles in this language yet.',
  previous: 'Previous',
  next: 'Next',
  backToBlog: 'Back to blog',
  pageOf: (page, total) => `Page ${page} of ${total}`,
};

export function uiText(language: string | undefined | null): UiText {
  return language?.toLowerCase().startsWith('zh') ? ZH : EN;
}
