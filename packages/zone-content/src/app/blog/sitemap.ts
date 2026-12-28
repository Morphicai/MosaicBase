import type { MetadataRoute } from "next";
import { fetchZoneEntryPaths, getSite } from "@mosaic-base/site-kit/server";
import { blogMount } from "../../lib/blog";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const mount = await blogMount();
    if (!mount) {
        const site = await getSite();
        return [{ url: new URL("/blog", site.publicUrl).href }];
    }
    const paths = await fetchZoneEntryPaths(mount.origin);
    return paths.map(path => ({ url: new URL(path, mount.origin).href }));
}
