import { cookies } from "next/headers";
import { canAny } from "@optimus/permission";
import { Notice } from "@optimus/design-system";
import type { SiteConfig } from "@optimus/site-contract";
import { COOKIE, core, requireSession } from "../../../lib/core";
import SiteSettings from "../../../components/SiteSettings";
export default async function SitePage() {
    const { codes } = await requireSession();
    const can = (code: string) => canAny({ type: "admin", codes }, [code]);
    if (!can("platform:document:read")) return <Notice role="alert">无权限：需要配置读取权限</Notice>;
    const result = await core<SiteConfig>("/site", (await cookies()).get(COOKIE)?.value);
    if (result.code !== 200) throw Error("站点设置读取失败");
    return <SiteSettings initial={result.data} canWrite={can("platform:document:write")} canReadMedia={can("platform:file:read")} canWriteMedia={can("platform:file:write")} />;
}
