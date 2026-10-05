import type { MetadataRoute } from 'next';
import { PRIVATE_PREFIXES } from './private-paths';

/**
 * robots 规则（纯函数；取数在 `app/robots.ts`）。
 *
 * - allow：站点根，加上每个有文案的语言前缀（design D8：allow 列表按语言展开）；
 * - disallow：接口、管理后台、认证回调、个人中心与调试页（共用 `private-paths`，与 proxy 同源）；
 * - sitemap：指向本站点自己的公开地址。
 *
 * `site` 为 null 表示站点配置读不到。这时不能让 robots.txt 报 5xx——抓取方会把它当成
 * "整站禁止抓取"——所以仍给出保守规则（根可抓、私有路径不可抓），只是没有 sitemap 行：
 * 没有可信的公开地址，就不编一个。
 */
export function buildRobots(site: { publicUrl: string; languages: string[] } | null): MetadataRoute.Robots {
  const disallow = PRIVATE_PREFIXES.map((prefix) => `${prefix}/`);
  if (!site) return { rules: [{ userAgent: '*', allow: ['/'], disallow }] };
  return {
    rules: [{ userAgent: '*', allow: ['/', ...site.languages.map((language) => `/${language}/`)], disallow }],
    sitemap: `${site.publicUrl.replace(/\/+$/, '')}/sitemap.xml`,
  };
}
