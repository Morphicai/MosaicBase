import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { LessThan, Repository } from "typeorm";
import { errors, type Adapter, type AdapterPayload } from "oidc-provider";
import { OAuthGrantEntity, OAuthModelEntity, OAuthQuotaEntity } from "./oauth.entity";

/** TypeORM-backed oidc-provider Adapter factory plus application grant state. */
@Injectable()
export class OAuthAdapter {
    private revocationQueue: Promise<unknown> = Promise.resolve();
    private quotaInitialization?: Promise<void>;

    constructor(
        @InjectRepository(OAuthModelEntity) private readonly models: Repository<OAuthModelEntity>,
        @InjectRepository(OAuthGrantEntity) private readonly grants: Repository<OAuthGrantEntity>,
        @InjectRepository(OAuthQuotaEntity) private readonly quotas: Repository<OAuthQuotaEntity>,
    ) {}

    forModel(kind: string): Adapter {
        return {
            upsert: async (id, payload, expiresIn) => { await this.upsert(kind, id, payload, expiresIn); },
            find: async id => this.find(kind, id),
            findByUid: async uid => this.findOne(kind, { uid }),
            findByUserCode: async userCode => this.findOne(kind, { userCode }),
            consume: async id => { await this.consume(kind, id); },
            destroy: async id => { await this.destroy(kind, id); },
            revokeByGrantId: async grantId => { await this.revokeByGrantId(grantId); },
        };
    }

    private async upsert(kind: string, id: string, payload: AdapterPayload, expiresIn?: number): Promise<void> {
        const expiresAt = typeof payload.exp === "number" ? payload.exp * 1000 : expiresIn === undefined ? null : Date.now() + expiresIn * 1000;
        const row = {
            kind, id,
            uid: typeof payload.uid === "string" ? payload.uid : undefined,
            userCode: typeof payload.userCode === "string" ? payload.userCode : undefined,
            grantId: typeof payload.grantId === "string" ? payload.grantId : undefined,
            payload: JSON.stringify(payload),
            expiresAt,
        };
        if (kind === "ReplayDetection") {
            // Unique insert-if-absent is required for concurrent replay prevention.
            await this.models.insert(row);
            return;
        }
        const existing = await this.models.findOne({ where: { kind, id } });
        await this.models.save({ ...row, consumedAt: existing?.consumedAt ?? null });
    }

    private async find(kind: string, id: string): Promise<AdapterPayload | undefined> {
        const row = await this.models.findOne({ where: { kind, id } });
        return this.toPayload(row);
    }

    private async findOne(kind: string, where: { uid?: string; userCode?: string }): Promise<AdapterPayload | undefined> {
        const row = await this.models.findOne({ where: { kind, ...where } });
        return this.toPayload(row);
    }

    private toPayload(row: OAuthModelEntity | null): AdapterPayload | undefined {
        if (!row) return undefined;
        if (row.expiresAt && Number(row.expiresAt) <= Date.now()) return undefined;
        const payload = JSON.parse(row.payload) as AdapterPayload;
        if (row.consumedAt) payload.consumed = Math.floor(row.consumedAt.getTime() / 1000);
        return payload;
    }

    private async consume(kind: string, id: string): Promise<void> {
        const consumedAt = new Date();
        const result = await this.models.createQueryBuilder()
            .update(OAuthModelEntity)
            .set({ consumedAt })
            .where("kind = :kind AND id = :id AND consumed_at IS NULL", { kind, id })
            .execute();
        if (result.affected !== 1) {
            const row = await this.models.findOne({ where: { kind, id } });
            if (row?.grantId) await this.revokeByGrantId(row.grantId);
            throw new errors.InvalidGrant(`${kind} already consumed`);
        }
    }

    private async destroy(kind: string, id: string): Promise<void> {
        if (kind === "Client") {
            await this.revokeClient(id);
            return;
        }
        await this.models.delete({ kind, id });
        if (kind === "Grant") await this.revokeGrantState(id);
    }

    async revokeByGrantId(grantId: string): Promise<void> {
        const run = () => this.models.manager.transaction(async manager => {
            await manager.delete(OAuthModelEntity, { grantId });
            await manager.delete(OAuthModelEntity, { kind: "Grant", id: grantId });
            await manager.update(OAuthGrantEntity, { grantId }, { revoked: true });
        });
        // SQLite has one writer/connection and rejects nested transactions. Preserve the
        // caller's error while serializing this instance's transaction queue.
        const result = this.revocationQueue.then(run, run);
        this.revocationQueue = result.catch(() => undefined);
        return result;
    }

    async createGrantState(input: { grantId: string; clientId: string; userId: string; credentialVersion: number; scopes: string[]; sourceEpoch?: string }): Promise<void> {
        await this.grants.save({
            grantId: input.grantId,
            clientId: input.clientId,
            userId: input.userId,
            credentialVersion: input.credentialVersion,
            scopes: JSON.stringify(input.scopes),
            sourceEpoch: input.sourceEpoch,
            revoked: false,
            expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        });
    }

    async grantState(grantId: string): Promise<OAuthGrantEntity | null> {
        return this.grants.findOne({ where: { grantId } });
    }

    async latestSource(userId: string): Promise<string | undefined> {
        const rows = await this.grants.find({ where: { userId, revoked: false }, order: { id: "DESC" }, take: 1 });
        return rows[0]?.sourceEpoch;
    }

    async revokeGrantState(grantId: string): Promise<void> {
        await this.grants.update({ grantId }, { revoked: true });
    }

    async revokeUserGrants(userId: string): Promise<void> {
        const rows = await this.grants.find({ where: { userId, revoked: false } });
        await Promise.all(rows.map(row => this.revokeByGrantId(row.grantId)));
    }

    async revokeClientGrants(clientId: string): Promise<void> {
        const rows = await this.grants.find({ where: { clientId, revoked: false } });
        await Promise.all(rows.map(row => this.revokeByGrantId(row.grantId)));
    }

    async revokeClient(clientId: string): Promise<void> {
        await this.revokeClientGrants(clientId);
        const result = await this.models.delete({ kind: "Client", id: clientId });
        if (result.affected === 1) await this.releaseClientReservation();
    }

    async revokeSourceGrants(selector: { connectionId?: string; realmId?: string; adminIdentityId?: string }): Promise<void> {
        const rows = await this.grants.find({ where: { revoked: false } });
        const grantIds = rows.filter(row => {
            if (!row.sourceEpoch) return false;
            try {
                const source = JSON.parse(row.sourceEpoch);
                if (selector.connectionId && source.connectionId !== selector.connectionId) return false;
                if (selector.realmId && source.realmId !== selector.realmId) return false;
                if (selector.adminIdentityId && source.adminIdentityId !== selector.adminIdentityId) return false;
                return true;
            } catch { return true; }
        }).map(row => row.grantId);
        await Promise.all(grantIds.map(grantId => this.revokeByGrantId(grantId)));
    }

    async reserveClient(): Promise<boolean> {
        if (!this.quotaInitialization) {
            this.quotaInitialization = (async () => {
                const existing = await this.quotas.findOne({ where: { id: "clients" } });
                if (existing) return;
                const clientCount = await this.clientCount();
                try { await this.quotas.insert({ id: "clients", clientCount }); }
                catch { /* A concurrent initializer wins and performs the atomic reservation. */ }
            })();
        }
        await this.quotaInitialization;
        const result = await this.quotas.createQueryBuilder().update(OAuthQuotaEntity)
            .set({ clientCount: () => "client_count + 1" })
            .where("id = :id AND client_count < 1000", { id: "clients" }).execute();
        return result.affected === 1;
    }

    async releaseClientReservation(): Promise<void> {
        await this.quotas.createQueryBuilder().update(OAuthQuotaEntity)
            .set({ clientCount: () => "client_count - 1" })
            .where("id = :id AND client_count > 0", { id: "clients" }).execute();
    }

    async cleanupExpired(): Promise<number> {
        const result = await this.models.delete({ expiresAt: LessThan(Date.now()) });
        return result.affected || 0;
    }

    async cleanupExpiredGrants(): Promise<number> {
        const result = await this.grants.delete({ expiresAt: LessThan(Date.now()) });
        return result.affected || 0;
    }

    async clientCount(): Promise<number> {
        return this.models.count({ where: { kind: "Client" } });
    }
}
