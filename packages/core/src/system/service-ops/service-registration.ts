import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { serializeSqliteTransaction } from "../../shared/database/transaction";
import { COMMERCE_CHECKOUT_RESERVATION_PREFIX, COMMERCE_SHOP_RESERVATION_PREFIX } from "@mosaic-base/common/dist/utils/commerce-reservation";
import { ServiceRegistryEntity } from "./service-registry.entity";
import { ApplicationDeclarationEntity } from "./manifest/application-declaration.entity";

export function rootOrigin(value: unknown): string | null {
    if (typeof value !== "string") return null;
    try {
        const url = new URL(value);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
            url.pathname !== "/" || url.search || url.hash) return null;
        return url.origin;
    } catch { return null; }
}

/** An origin can be claimed by a pending declaration or by the last approved routing configuration. */
export async function findDeclarationAtOrigin(manager: EntityManager, origin: string) {
    const sources = manager.getRepository(ApplicationDeclarationEntity);
    const source = await sources.findOne({ where: { origin } });
    if (source) return source;
    const owners = await manager.getRepository(ServiceRegistryEntity).find({
        select: ["id", "baseUrl"], where: { manifestVersion: 2, baseUrl: origin },
    });
    for (const owner of owners) {
        const live = await sources.findOne(owner.id);
        if (live?.activeFingerprint) return live;
    }
    return null;
}

export async function assertOriginAvailableForDeclaration(manager: EntityManager, origin: string, serviceId: number, adoptedIds: readonly number[] = []) {
    const source = await findDeclarationAtOrigin(manager, origin);
    if (source && source.serviceId !== serviceId) throw new ConflictException("APPLICATION_ORIGIN_IN_USE");
    const registered = await manager.getRepository(ServiceRegistryEntity).find({
        select: ["id", "baseUrl", "declarationOwnerId", "manifestVersion"],
    });
    if (registered.some(row => row.id !== serviceId && !adoptedIds.includes(row.id) && row.declarationOwnerId == null &&
        row.manifestVersion !== 2 && rootOrigin(row.baseUrl) === origin))
        throw new ConflictException("APPLICATION_MANUAL_ENTRY_EXISTS");
}

export function isCommerceInstancePage(row: { entryType?: string | null; gatewayTargets?: ServiceRegistryEntity["gatewayTargets"] }) {
    const page = row.gatewayTargets?.page;
    return row.entryType === "zone" && Object.keys(row.gatewayTargets ?? {}).length === 1 &&
        page?.serviceKey === "order-service" && (page.basePath === "/storefront" || page.basePath === "/checkout");
}

export function isCommerceInstanceWrite(key: string, current: ServiceRegistryEntity | null, entry:
    Parameters<typeof isCommerceInstancePage>[0] & { enabled?: boolean; trustLevel?: string; grants?: string[];
        baseUrl?: string; scope?: string; pathPattern?: string }) {
    if (!isCommerceInstancePage(entry) || entry.trustLevel !== "first-party" || entry.grants?.length !== 0)
        return false;
    if (current) return isCommerceInstancePage(current) && current.trustLevel === "first-party" &&
        !current.grants?.length && rootOrigin(current.baseUrl) === rootOrigin(entry.baseUrl) &&
        current.gatewayTargets?.page?.basePath === entry.gatewayTargets?.page?.basePath &&
        current.pathPattern === entry.pathPattern && (current.scope || null) === (entry.scope || null);
    const prefix = entry.gatewayTargets?.page?.basePath === "/checkout"
        ? COMMERCE_CHECKOUT_RESERVATION_PREFIX : COMMERCE_SHOP_RESERVATION_PREFIX;
    return key.startsWith(prefix) && entry.scope === key && entry.enabled === false;
}

/** Serialize origin checks across entry points. Retry only transient database contention. */
export function serviceRegistrationTransaction<T>(manager: EntityManager, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return serializeSqliteTransaction(manager.connection, async () => {
        for (let attempt = 0; ; attempt++) {
            try { return await manager.transaction("SERIALIZABLE", work); }
            catch (error) {
                if (attempt === 3 || !["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "40001", "40P01"]
                    .includes(error?.driverError?.code || error?.code)) throw error;
                await new Promise(resolve => setTimeout(resolve, 8 * (attempt + 1)));
            }
        }
    });
}
