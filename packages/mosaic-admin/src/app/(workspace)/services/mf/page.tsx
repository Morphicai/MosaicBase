import Link from "next/link";
import { matches } from "@mosaic-base/permission";
import { Button } from "@/components/ui/button";
import { FederationManager } from "@/components/federation-manager";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin } from "@/lib/session";

export async function generateMetadata() {
    const { t } = await dictionary();
    return { title: t.mfRegistryUi.title };
}

export default async function MfRegistryPage() {
    const [{ t, locale }, session] = await Promise.all([dictionary(), requireAdmin()]);
    if (!session.user) return <StatusPanel t={t} />;
    const permissions = session.user.perms;
    if (!permissions.some(p => matches(p, "platform:mf:read"))) return <StatusPanel t={t} kind="forbidden" />;
    return <div className="space-y-4">
        {permissions.some(p => matches(p, "platform:service:read")) && <Button asChild variant="outline">
            <Link href="/services">{t.serviceUi.backToApplications}</Link>
        </Button>}
        <FederationManager permissions={permissions} locale={locale} />
    </div>;
}
