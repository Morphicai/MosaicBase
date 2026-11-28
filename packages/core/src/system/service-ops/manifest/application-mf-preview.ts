import { parseMfRelease, TARGETS } from "@mosaic-base/app-runtime/protocol";
import type { ApplicationDeclaration, MfRelease } from "@mosaic-base/app-runtime/protocol";
import { forEachServiceBounded, serviceCheck } from "../service-check";

export type MfPreview = {
    packages: { producer: string; version: string; capabilities: {
        id: string; major: number; description: string; targets: string[];
    }[] }[];
    unavailable: number;
};

export async function readDeclaredRelease(origin: string, reference: string, appKey: string, signal: AbortSignal): Promise<MfRelease> {
    const url = new URL(reference, origin);
    const metadata = await serviceCheck(url.href, { timeoutMs: 4_000, signal, json: true,
        headers: { accept: "application/json", "cache-control": "no-cache" } });
    if (!metadata.ok) throw new Error(`MF_DISCOVERY_RELEASE_HTTP_${metadata.status}`);
    const release = parseMfRelease(metadata.data, reference);
    if (!release.producer.startsWith(`app.${appKey}.`)) throw new Error("MF_DISCOVERY_PUBLISHER_MISMATCH");
    return release;
}

export async function previewMf(origin: string, declaration: ApplicationDeclaration): Promise<MfPreview | undefined> {
    const references = declaration.mfReleases ?? [];
    if (!references.length) return undefined;
    const signal = AbortSignal.timeout(3_000);
    const packages = new Map<string, MfPreview["packages"][number]>();
    await forEachServiceBounded(references, async reference => {
        try {
            const release = await readDeclaredRelease(origin, reference, declaration.appKey, signal);
            packages.set(reference, { producer: release.producer, version: release.version,
                capabilities: release.capabilities.map(({ id, major, description, exposes }) => ({
                    id, major, description, targets: TARGETS.filter(target => Boolean(exposes[target])),
                })),
            });
        } catch { /* Description unavailable; this does not block application integration. */ }
    }, signal);
    return { packages: references.flatMap(reference => {
        const pkg = packages.get(reference);
        return pkg ? [pkg] : [];
    }),
        unavailable: references.length - packages.size };
}
