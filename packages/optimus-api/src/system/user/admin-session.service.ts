import { Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { IAtomicCacheService } from "@mosaic-base/cache-contract";
import { randomUUID } from "crypto";
import ms from "ms";
import { ATOMIC_CACHE_SERVICE } from "../cache/cache.constants";

export type AdminSessionPurpose = "normal" | "password-change";
export interface AdminTokenPayload {
    id: string;
    credentialVersion: number;
    purpose: AdminSessionPurpose;
    sid?: string;
    parentSid?: string;
    exp?: number;
    mosaicEmbed?: { ownerKey: string; serviceKey: string; scope: string };
}
export interface AdminSessionRecord {
    userId: string;
    credentialVersion: number;
    purpose: AdminSessionPurpose;
    createdAt: number;
    expiresAt: number;
}
const NAMESPACE = "admin-session";
const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Immutable records: renewal can never recreate a deleted session. */
@Injectable()
export class AdminSessionService {
    constructor(@Inject(ATOMIC_CACHE_SERVICE) private readonly state: IAtomicCacheService,
        private readonly config: ConfigService, private readonly jwt: JwtService) {}

    async create(userId: string, credentialVersion: number, purpose: AdminSessionPurpose = "normal", recoveryDeadline?: number) {
        const now = Date.now();
        const lifetime = purpose === "password-change" ? 900 : this.seconds("jwt.refreshExpiresIn");
        const expiresAt = Math.floor(Math.min(now + lifetime * 1000, recoveryDeadline ?? Infinity) / 1000) * 1000;
        if (expiresAt <= now) throw new UnauthorizedException("Recovery credential expired");
        const sid = randomUUID();
        const record: AdminSessionRecord = { userId, credentialVersion, purpose, createdAt: now, expiresAt };
        await this.perform(async () => {
            if (!await this.state.setIfAbsent(NAMESPACE, sid, record, { ttlSeconds: Math.ceil((expiresAt - now) / 1000) }))
                throw new Error("Session allocation failed");
        });
        return this.sign(sid, record);
    }

    async read(payload: AdminTokenPayload): Promise<AdminSessionRecord | null> {
        const sid = payload?.mosaicEmbed ? payload.parentSid : payload?.sid;
        if (typeof sid !== "string" || !SID.test(sid) || typeof payload.id !== "string" || !Number.isSafeInteger(payload.credentialVersion)) return null;
        if (payload.purpose !== "normal" && payload.purpose !== "password-change") return null;
        if (!Number.isSafeInteger(payload.exp)) return null;
        const result = await this.perform(() => this.state.get<AdminSessionRecord>(NAMESPACE, sid));
        if (!result.hit) return null;
        const record = result.value;
        if (!record || record.userId !== payload.id || record.credentialVersion !== payload.credentialVersion || record.purpose !== payload.purpose ||
            !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= Date.now() || payload.exp! * 1000 > record.expiresAt ||
            payload.mosaicEmbed && record.purpose !== "normal") return null;
        return record;
    }

    async renew(payload: AdminTokenPayload) {
        if (payload.mosaicEmbed || payload.purpose !== "normal") throw new UnauthorizedException();
        const record = await this.read(payload);
        if (!record) throw new UnauthorizedException();
        return this.sign(payload.sid!, record);
    }

    async revoke(sid: string): Promise<void> {
        if (!SID.test(sid)) throw new UnauthorizedException();
        await this.perform(() => this.state.delete(NAMESPACE, sid));
    }

    private sign(sid: string, record: AdminSessionRecord) {
        const remaining = Math.floor((record.expiresAt - Date.now()) / 1000);
        if (remaining < 1) throw new UnauthorizedException();
        const expiresIn = Math.min(remaining, this.seconds("jwt.expiresin"));
        return {
            accessToken: "Bearer " + this.jwt.sign({ id: record.userId, credentialVersion: record.credentialVersion, sid, purpose: record.purpose }, { expiresIn }),
            session: { purpose: record.purpose, expiresAt: record.expiresAt },
        };
    }

    private seconds(key: string): number {
        const value = this.config.get<string | number>(key);
        const seconds = typeof value === "number" ? value : typeof value === "string" ? ms(value) / 1000 : NaN;
        if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new ServiceUnavailableException("Invalid administrator session lifetime");
        return seconds;
    }

    private async perform<T>(operation: () => Promise<T>): Promise<T> {
        try { return await operation(); }
        catch { throw new ServiceUnavailableException("Administrator session state unavailable"); }
    }
}
