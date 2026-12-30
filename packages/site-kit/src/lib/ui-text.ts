/**
 * 页面骨架里的少量固定文案（空状态、翻页、返回链接）。
 *
 * 这些不是运营内容，站点配置里也没有承载它们的字段：给每个语言都开字段会把契约撑大，
 * 而它们只有寥寥几个词。所以内置中文与英文两套；站点启用了其他语言时回退到英文，
 * 不在页面上混入另一种语言的随机文案。运营者能改的通用名称、描述和SEO来自站点配置；
 * 页头全局导航由注册数据驱动(见 lib/nav.ts),首页内容由动态词条驱动(见首页渲染器)。
 */
export interface UiText {
  /** 页头导航(注册数据驱动;已知命名空间根的双语标签)。 */
  navProducts: string;
  navUseCases: string;
  navDocs: string;
  /** 壳兜底首页的引导态(未配置 home.* 动态词条时)。 */
  homeEmptyHint: string;
  homeEmptyKeysHint: string;
  /** 首页主视觉的次级按钮。 */
  viewDocs: string;
  blog: string;
  emptyArticles: string;
  /** 博客搜索。 */
  searchPlaceholder: string;
  searchButton: string;
  clearSearch: string;
  noMatches: (keyword: string) => string;
  previous: string;
  next: string;
  backToBlog: string;
  /** 页头：登录入口与用户菜单。 */
  signIn: string;
  signUp: string;
  signOut: string;
  profile: string;
  settings: string;
  loading: string;
  capabilitiesUnavailable: string;
  capabilitiesReconnecting: string;
  capabilitiesRetry: string;
  capabilitiesRetrying: string;
  capabilitiesRefreshNeeded: string;
  capabilitiesRefresh: string;
  openMenu: string;
  closeMenu: string;
  language: string;
  /** 文章页：这篇文章还有哪些语言版本。 */
  alsoAvailableIn: string;
  /** 文章元信息与标签。 */
  author: string;
  published: string;
  views: string;
  tags: string;
  /** 授权预览页顶部横幅。 */
  previewBanner: string;
  previewRemoved: string;
  /** 登录弹窗：标题与无障碍标签。 */
  createAccount: string;
  signInTitle: string;
  closeSignInDialog: string;
  /** 404 页。 */
  notFoundTitle: string;
  notFoundDescription: string;
  backToHome: string;
  /** "第 2 / 5 页" */
  pageOf: (page: number, total: number) => string;
}

const ZH: UiText = {
  navProducts: '产品',
  navUseCases: '使用场景',
  navDocs: '文档',
  homeEmptyHint: '首页还没有配置内容。',
  homeEmptyKeysHint: '在后台动态内容中配置 home.* 词条即可编排首页；也可以注册 `/` 精确条目让业务镜像接管首页。',
  viewDocs: '查看文档',
  blog: '博客',
  emptyArticles: '这个语言下还没有文章。',
  searchPlaceholder: '搜索文章…',
  searchButton: '搜索',
  clearSearch: '清除搜索',
  noMatches: (keyword) => `没有找到与「${keyword}」相关的文章。`,
  previous: '上一页',
  next: '下一页',
  backToBlog: '返回博客',
  signIn: '登录',
  signUp: '注册',
  signOut: '退出登录',
  profile: '个人中心',
  settings: '设置',
  loading: '加载中…',
  capabilitiesUnavailable: '部分交互暂不可用，页面内容仍可浏览。请重新连接后再试。',
  capabilitiesReconnecting: '正在重新连接，页面内容仍可浏览。',
  capabilitiesRetry: '重新连接',
  capabilitiesRetrying: '正在连接…',
  capabilitiesRefreshNeeded: '站点组件已更新。刷新页面可载入当前版本。',
  capabilitiesRefresh: '刷新页面',
  openMenu: '打开菜单',
  closeMenu: '关闭菜单',
  language: '语言',
  alsoAvailableIn: '其他语言版本',
  author: '作者',
  published: '发布时间',
  views: '浏览量',
  tags: '标签',
  previewBanner: '授权预览 · 未发布内容 · 过期 1 小时',
  previewRemoved: '此预览对应的内容版本已清理，请返回管理后台重新生成预览链接。',
  createAccount: '创建账户',
  signInTitle: '登录',
  closeSignInDialog: '关闭登录窗口',
  notFoundTitle: '页面未找到',
  notFoundDescription: '你访问的页面不存在，或已被移动。',
  backToHome: '返回首页',
  pageOf: (page, total) => `第 ${page} / ${total} 页`,
};

const EN: UiText = {
  navProducts: 'Products',
  navUseCases: 'Use Cases',
  navDocs: 'Docs',
  homeEmptyHint: 'The home page has no configured content yet.',
  homeEmptyKeysHint: 'Configure the home.* dynamic entries in the admin console to compose this page — or register a `/` exact route entry to hand the home page to a business image.',
  viewDocs: 'View Docs',
  blog: 'Blog',
  emptyArticles: 'There are no articles in this language yet.',
  searchPlaceholder: 'Search articles…',
  searchButton: 'Search',
  clearSearch: 'Clear search',
  noMatches: (keyword) => `No articles match “${keyword}”.`,
  previous: 'Previous',
  next: 'Next',
  backToBlog: 'Back to blog',
  signIn: 'Sign In',
  signUp: 'Sign Up',
  signOut: 'Sign Out',
  profile: 'Profile',
  settings: 'Settings',
  loading: 'Loading...',
  capabilitiesUnavailable: 'Some interactions are unavailable. You can keep reading while you reconnect.',
  capabilitiesReconnecting: 'Reconnecting. You can keep reading this page.',
  capabilitiesRetry: 'Reconnect',
  capabilitiesRetrying: 'Connecting…',
  capabilitiesRefreshNeeded: 'Site components have been updated. Refresh the page to load the current version.',
  capabilitiesRefresh: 'Refresh page',
  openMenu: 'Open menu',
  closeMenu: 'Close menu',
  language: 'Language',
  alsoAvailableIn: 'Also available in',
  author: 'Author',
  published: 'Published',
  views: 'Views',
  tags: 'Tags',
  previewBanner: 'Authorized preview · Unpublished content · Expires in 1 hour',
  previewRemoved: 'This preview snapshot has been removed. Generate a new preview link in the administration workspace.',
  createAccount: 'Create account',
  signInTitle: 'Sign in',
  closeSignInDialog: 'Close sign-in dialog',
  notFoundTitle: 'Page Not Found',
  notFoundDescription: "The page you are looking for doesn't exist or has been moved.",
  backToHome: 'Back to Home',
  pageOf: (page, total) => `Page ${page} of ${total}`,
};

export function uiText(language: string | undefined | null): UiText {
  return language?.toLowerCase().startsWith('zh') ? ZH : EN;
}
