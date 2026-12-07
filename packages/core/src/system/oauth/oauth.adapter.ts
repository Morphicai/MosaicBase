import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { LessThan, Repository } from "typeorm";
import type { Adapter, AdapterPayload } from "oidc-provider";
import { OAuthGrantEntity, OAuthModelEntity } from "./oauth.entity";

/** TypeORM-backed oidc-provider Adapter factory plus application grant state. */
@Injectable()
export class OAuthAdapter {
    constructor(
        @InjectRepository(OAuthModelEntity) private readonly models: Repository<OAuthModelEntity>,
        @InjectRepository(OAuthGrantEntity) private readonly grants: Repository<OAuthGrantEntity>,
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
        // oidc-provider ignores a false return; conflicting consumption must throw.
        if (result.affected !== 1) throw new Error("oauth_model_consumed");
    }

    private async destroy(kind: string, id: string): Promise<void> {
        await this.models.delete({ kind, id });
        if (kind === "Grant") await this.revokeGrantState(id);
    }

    async revokeByGrantId(grantId: string): Promise<void> {
        await this.models.delete({ grantId });
        await this.models.delete({ kind: "Grant", id: grantId });
        await this.revokeGrantState(grantId);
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

    async revokeGrantState(grantId: string): Promise<void> {
        await this.grants.update({ grantId }, { revoked: true });
    }

    async revokeUserGrants(userId: string): Promise<void> {
        const rows = await this.grants.find({ where: { userId, revoked: false } });
        await Promise.all(rows.map(row => this.revokeByGrantId(row.grantId)));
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
