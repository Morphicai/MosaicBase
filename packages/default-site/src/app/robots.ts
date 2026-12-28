import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { getLanguagesWithCopy, getSite } from '@mosaic-base/site-kit/server';
import { buildRobots, readPortalMount } from '@mosaic-base/site-kit/server';

// 站点配置每次都要现取：运营者改了公开地址或语言，robots 要跟着变。
export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  try {
    const site = await getSite();
    const mount = readPortalMount(await headers());
    return buildRobots({ publicUrl: mount?.origin ?? site.publicUrl, languages: await getLanguagesWithCopy(site.enabledLanguages) });
  } catch (error) {
    console.error('[robots] 站点配置读取失败，使用保守规则：', (error as Error).message);
    return buildRobots(null);
  }
}
