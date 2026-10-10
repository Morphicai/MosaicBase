import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { core } from "@/lib/core";
import {
    filterEmbedEntries,
    findEmbedEntry,
    type EmbedEntry,
} from "@/lib/embed";
import { StatusPanel } from "@/components/status-panel";
import { EmbedHost } from "@/components/embed-host";
export default async function EmbeddedPage({
    params,
}: {
    params: Promise<{ serviceKey: string }>;
}) {
    const [{ serviceKey }, { t, locale }, entry] = await Promise.all([
        params,
        dictionary(),
        requireAdmin(),
    ]);
    if (!entry.user) return <StatusPanel t={t} />;
    let tree: EmbedEntry[];
    try {
        tree = await core<EmbedEntry[]>(
            "system/services/entries",
            (await sessionToken())!,
        );
    } catch {
        return <StatusPanel t={t} retry={`/embed/${serviceKey}`} />;
    }
    const application = findEmbedEntry(
        filterEmbedEntries(tree, entry.user),
        serviceKey,
    );
    if (!application?.embedUrl) return <StatusPanel t={t} kind="forbidden" />;
    return (
        <EmbedHost
            serviceKey={serviceKey}
            title={application.menuTitle}
            locale={locale}
            t={t}
        />
    );
}
