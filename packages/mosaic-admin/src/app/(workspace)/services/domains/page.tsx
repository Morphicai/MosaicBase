import { matches } from "@mosaic-base/permission";
import { PortalDomainsManager } from "@/components/portal-domains-manager";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin } from "@/lib/session";

export default async function PortalDomainsPage() {
    const [{ t, locale }, { user }] = await Promise.all([dictionary(), requireAdmin()]);
    if (!user) return <StatusPanel t={t} />;
    if (!user.perms.some(perm => matches(perm, "platform:service:read"))) return <StatusPanel t={t} kind="forbidden" />;
    return <PortalDomainsManager canRegisterIdentity={user.type === 0} zh={locale === "zh-CN"} canWrite={user.perms.some(perm => matches(perm, "platform:service:write"))} />;
}
