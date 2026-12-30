import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { Connection } from "typeorm";
import { databaseTransaction } from "../../shared/database/transaction";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { sha256 } from "./capability-artifacts";
import { ID, SLUG } from "./capability-registry.contract";
import { MfIdentity } from "./capability-registry.entity";

export const mfExtensions = () => process.env.MOSAIC_MF_EXTENSIONS === "true";
export const mfNodeExtensions = () => mfExtensions() && process.env.MOSAIC_MF_NODE_EXTENSIONS === "true";
export const mfCredentialHeader = "x-mosaic-mf-credential";

@Injectable()
export class CapabilityIdentity {
    constructor(private readonly db: Connection) {}

    async issue(serviceKey: string, expectedServiceId: number, nodeCapabilities: string[]) {
        if (typeof serviceKey !== "string" || !SLUG.test(serviceKey) || !Number.isInteger(expectedServiceId) || expectedServiceId < 1 ||
            !Array.isArray(nodeCapabilities) || nodeCapabilities.length > 64 ||
            nodeCapabilities.some(key => typeof key !== "string" || !key.startsWith("app.") || key.length > 150 || !ID.test(key)) ||
            (nodeCapabilities.length > 0 && !mfNodeExtensions())) throw new BadRequestException("MF_INVALID_IDENTITY_SCOPE");
        const credential = randomBytes(32).toString("base64url");
        try {
            return await databaseTransaction(this.db.manager, async tx => {
                const service = await tx.getRepository(ServiceRegistryEntity).findOne({ key: serviceKey });
                if (!service || service.id !== expectedServiceId || !service.enabled) throw new ConflictException("MF_SERVICE_CHANGED");
                const identities = tx.getRepository(MfIdentity);
                const current = await identities.findOne(service.id);
                const scope = [...new Set(nodeCapabilities)].sort();
                const row = { serviceId: service.id, hash: sha256(credential), nodeCapabilities: scope };
                if (!current) await identities.insert(row);
                else await identities.update(service.id, row);
                return { credential, nodeCapabilities: scope, serviceId: service.id };
            });
        } catch (error) {
            if (["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(error?.driverError?.code))
                throw new ConflictException("MF_IDENTITY_CONFLICT");
            throw error;
        }
    }

    async listGrants() {
        const rows = await this.db.getRepository(MfIdentity).createQueryBuilder("identity")
            .select(["identity.serviceId", "identity.nodeCapabilities"]).where("identity.hash IS NOT NULL").getMany();
        return rows.map(({ serviceId, nodeCapabilities }) => ({ serviceId, nodeCapabilities }));
    }

    async revoke(serviceId: number) {
        if (!Number.isInteger(serviceId) || serviceId < 1) throw new BadRequestException("MF_INVALID_SERVICE_INSTANCE");
        const result = await this.db.getRepository(MfIdentity).update(serviceId, { hash: null, nodeCapabilities: [] });
        if (result.affected !== 1) throw new NotFoundException("MF_IDENTITY_NOT_FOUND");
    }

    async check(credential: unknown) {
        if (typeof credential !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(credential)) return null;
        const tx = this.db.manager;
        const identity = await tx.getRepository(MfIdentity).findOne({ hash: sha256(credential) });
        if (!identity) return null;
        const service = await tx.getRepository(ServiceRegistryEntity).findOne(identity.serviceId);
        return service?.enabled ? { identity, service } : null;
    }

    async consumer(credential: unknown, serviceKey?: string) {
        if (!mfNodeExtensions()) return [];
        const match = await this.check(credential);
        if (!match || (serviceKey && serviceKey !== match.service.key) || !match.service.grants?.includes("shell-config:read")) return [];
        return match.identity.nodeCapabilities;
    }
}
