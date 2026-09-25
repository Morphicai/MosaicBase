import { BadRequestException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { JwtService } from "@nestjs/jwt";
import { Repository } from "typeorm";
import { ClientUserEntity } from "./entities/client-user.entity";
import { UserStatus } from "./enums/user-status.enum";
import { ClientSessionService, VerifiedClientSession } from "../../system/client-auth/client-session.service";
import { AuthExternalIdentityEntity } from "../../system/client-auth/entities/auth-external-identity.entity";

export type PublicProfileLevel = "basic" | "full";

/** Authentication identifiers are Auth-owned; this service only exposes business-user profiles. */
export const PUBLIC_PROFILE_FIELDS: Record<PublicProfileLevel, readonly (keyof ClientUserEntity)[]> = {
    basic: ["userId", "username", "nickname", "avatar"],
    full: ["userId", "username", "nickname", "avatar", "email", "status", "createdAt"],
};

export type PublicProfile = Partial<Pick<ClientUserEntity, (typeof PUBLIC_PROFILE_FIELDS)["full"][number]>>;
export interface ClientProfileView {
    userId: string;
    username: string | null;
    nickname: string | null;
    avatar: string | null;
    email: string | null;
    emailSource: "platform" | "provider" | null;
    emailVerified: boolean | null;
    status: UserStatus;
    createdAt: Date;
}

@Injectable()
export class ClientUserService {
    constructor(
        @InjectRepository(ClientUserEntity)
        private readonly userRepository: Repository<ClientUserEntity>,
        @InjectRepository(AuthExternalIdentityEntity)
        private readonly externalIdentities: Repository<AuthExternalIdentityEntity>,
        private readonly jwtService: JwtService,
        private readonly sessionService: ClientSessionService,
    ) {}

    async findById(userId: string): Promise<ClientUserEntity | null> {
        return this.userRepository.findOne({ where: { userId } });
    }

    async findPublicProfileById(userId: string, level: PublicProfileLevel): Promise<PublicProfile | null> {
        const fields = PUBLIC_PROFILE_FIELDS[level];
        if (!fields) throw new BadRequestException(`未知的资料档位: ${level}`);
        return this.userRepository.findOne({ where: { userId }, select: [...fields] }) ?? null;
    }

    async findProfileViewById(userId: string): Promise<ClientProfileView | null> {
        const user = await this.findById(userId);
        if (!user) return null;
        const identity = (await this.externalIdentities.find({
            where: { userId },
            order: { lastAuthenticatedAt: "DESC" } as any,
            take: 1,
        }))[0];
        const snapshot = identity?.profileSnapshot || {};
        const providerEmail = stringValue(snapshot.email);
        return {
            userId: user.userId,
            username: user.username,
            nickname: user.nickname || stringValue(snapshot.displayName) || stringValue(snapshot.username),
            avatar: user.avatar || stringValue(snapshot.avatar),
            email: user.email || providerEmail,
            emailSource: user.email ? "platform" : providerEmail ? "provider" : null,
            emailVerified: user.email ? null : snapshot.emailVerified === true,
            status: user.status,
            createdAt: user.createdAt,
        };
    }

    async verifyToken(token: string): Promise<ClientUserEntity | null> {
        return (await this.verifyTokenDetails(token))?.user ?? null;
    }

    /** Every current platform token must resolve to an active Auth session. */
    async verifyTokenDetails(token: string): Promise<VerifiedClientSession | null> {
        try {
            const payload = this.jwtService.verify<{ type?: string; sub?: string; sid?: string; realm?: string; aud?: string }>(token);
            if (payload.type !== "client_user" || !payload.sub || !payload.sid || !payload.realm || !payload.aud) return null;
            const user = await this.findById(payload.sub);
            if (!user || user.status !== UserStatus.ACTIVE) return null;
            return this.sessionService.verify(payload.sid, payload.sub, payload.realm, payload.aud);
        } catch {
            return null;
        }
    }

    async revokeSession(sessionId: string): Promise<void> {
        await this.sessionService.revoke(sessionId);
    }
}

function stringValue(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value.trim() : null;
}
