/**
 * 不对外公开的路径前缀。proxy 与 robots 共用这一份，两边不会各写各的而漂移。
 */

/** 演示 / 调试页：生产环境由 proxy 改写成 404，开发环境可用。 */
export const DEBUG_PREFIXES = [
  '/debug-login',
  '/api-test',
  '/api-examples',
  '/business-demo',
  '/auth-modal-demo',
  '/design-system-demo',
  '/components',
  '/examples',
];

/** 不该被搜索引擎抓取的路径：接口、管理后台、认证回调、个人中心，以及上面的调试页。 */
export const PRIVATE_PREFIXES = ['/api', '/admin', '/auth', '/profile', ...DEBUG_PREFIXES];

/** 路径是否落在某个前缀之下。整段匹配：`/profile` 不会误伤 `/profiles`。 */
export function isPrivatePath(pathname: string): boolean {
  return PRIVATE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
