import { ConflictException } from "@nestjs/common";
import { ApplicationDeclaration } from "@mosaic-base/app-runtime/protocol";
import { EntityManager } from "typeorm";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { rootOrigin } from "../service-registration";

const ownerKey = "zone-content";
const entries = new Map([
    ["page:blog", ["zone-content-blog-plain", "/blog/*", "/blog"]],
    ["page:locale", ["zone-content-blog-locale", "/:locale/blog/*", ""]],
    ["page:preview", ["zone-content-preview", "/:locale/preview/*", ""]],
    ["page:news", ["zone-content-news", "/news/*", "/news"]],
    ["page:announcements", ["zone-content-announcements", "/announcements/*", "/announcements"]],
    ["page:articles", ["zone-content-articles", "/article/*", "/article"]],
    ["asset:assets", ["zone-content-blog-assets", "/content-static/:group/*", "/content-static"]],
]);

export function blogEntryKey(service: ServiceRegistryEntity, identity: string) {
    return service.key === ownerKey && service.trustLevel === "first-party" ? entries.get(identity)?.[0] : undefined;
}

/** Only the prepared Blog identity can adopt the exact rows created by its old installer. */
export async function legacyBlogEntries(manager: EntityManager, service: ServiceRegistryEntity, origin: string, app: ApplicationDeclaration) {
    const result = new Map<string, ServiceRegistryEntity>();
    if (service.key !== ownerKey || service.trustLevel !== "first-party" || app.appKey !== service.key ||
        service.entryType !== "none" || rootOrigin(service.baseUrl) !== origin) return result;
    const repository = manager.getRepository(ServiceRegistryEntity);
    for (const entry of app.entries) {
        const identity = `${entry.type}:${entry.id}`;
        const [key, pattern, basePath] = entries.get(identity) ?? [];
        if (!key) continue;
        const row = await repository.findOne({ key });
        if (!row || row.declarationOwnerId === service.id) continue;
        if (row.declarationOwnerId != null || row.entryType !== "zone" || row.trustLevel !== "first-party" ||
            rootOrigin(row.baseUrl) !== origin || row.parentKey !== ownerKey ||
            row.pathPattern !== pattern || row.scope !== key ||
            row.gatewayTargets?.page?.serviceKey !== ownerKey ||
            (row.gatewayTargets.page.basePath || "") !== basePath ||
            Object.keys(row.gatewayTargets).length !== 1) {
            throw new ConflictException("APPLICATION_LEGACY_ENTRY_CHANGED: " + key);
        }
        result.set(key, row);
    }
    return result;
}
