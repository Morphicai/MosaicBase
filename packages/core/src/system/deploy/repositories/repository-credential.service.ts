import { BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Repository } from "typeorm";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { exactReturnUrlForOrigin, origin } from "../onboarding/secret-enrollment.service";
import { RepositoryCredentialTicketEntity } from "./repository-management.entity";
import { ManagedRepositoriesService, RepositoryActor } from "./managed-repositories.service";
import { OAuthService } from "../../oauth/oauth.service";
import { RepositoryConnectionEntity } from "./storage.entity";

const TTL_MS = 10 * 60_000;
const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const same = (expected: string, actual: string) => {
    const left = Buffer.from(expected); const right = Buffer.from(actual);
    return left.length === right.length && timingSafeEqual(left, right);
};

/** 已就绪 token 连接的重新授权:票据表保存哈希;命令结果为支持恢复会保存限时链接。 */
@Injectable()
export class RepositoryCredentialService {
    constructor(
        @InjectRepository(RepositoryCredentialTicketEntity) private readonly tickets: Repository<RepositoryCredentialTicketEntity>,
        @InjectRepository(RepositoryConnectionEntity) private readonly connections: Repository<RepositoryConnectionEntity>,
        private readonly repositories: ManagedRepositoriesService,
        private readonly logs: OperationLogService,
        private readonly oauth: OAuthService,
    ) {}

    async issue(actor: RepositoryActor, clientId: string, connectionId: string, input: { coreOrigin: string; returnUrl: string; grantId: string; throughAdmin?: boolean }) {
        const connection = await this.connections.findOne(connectionId);
        if (!connection) throw new NotFoundException("REPO_CONNECTION_NOT_FOUND");
        if (connection.authMode !== "access-token") throw new ConflictException("REPOSITORY_ACTION_NOT_APPLICABLE");
        if (!input.grantId || !await this.oauth.isSetupCallbackGrantCurrent(input.grantId, actor.id, clientId))
            throw new ForbiddenException("SETUP_ACCESS_DENIED");
        const coreOrigin = origin(input.coreOrigin);
        const returnUrl = exactReturnUrlForOrigin(input.returnUrl, coreOrigin);
        const token = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + TTL_MS);
        await this.tickets.insert({ id: randomUUID(), tokenHash: digest(token), connectionId, actorId: actor.id, clientId,
            state: "active", result: { coreOrigin, returnUrl, grantId: input.grantId }, expiresAt });
        await this.logs.createLog({ module: "managed-repository", action: "connection-reauthorization-issued",
            description: "Repository connection credential enrollment issued", userId: actor.id, afterData: { connectionId }, status: "success" });
        const path = input.throughAdmin ? "/api/deploy/repository-credentials" : "/system/deploy/repository-credentials";
        return { enrollmentUrl: coreOrigin + path + "/" + encodeURIComponent(token), expiresAt };
    }

    /** 表单只需要 CSRF 令牌。票据缺失、已用、过期或不属于当前用户时返回 expired,由页面说明。 */
    async form(actorId: string, token: string): Promise<{ expired: true } | { expired: false; csrfToken: string }> {
        if (!TOKEN.test(token)) return { expired: true };
        const ticket = await this.tickets.findOne({ tokenHash: digest(token) });
        if (!ticket || ticket.state !== "active" || ticket.expiresAt <= new Date() || ticket.actorId !== actorId || !await this.grantCurrent(ticket)) return { expired: true };
        return { expired: false, csrfToken: token };
    }

    private async grantCurrent(ticket: RepositoryCredentialTicketEntity): Promise<boolean> {
        const grantId = ticket.result?.grantId;
        return typeof grantId === "string" && this.oauth.isSetupCallbackGrantCurrent(grantId, ticket.actorId, ticket.clientId);
    }

    async submit(actor: RepositoryActor, token: string, input: { csrfToken: unknown; credential: unknown; origin: unknown }): Promise<{ redirectUrl: string }> {
        if (!TOKEN.test(token)) throw new GoneException("SETUP_FLOW_EXPIRED");
        const ticket = await this.tickets.findOne({ tokenHash: digest(token) });
        if (!ticket || ticket.state !== "active" || ticket.expiresAt <= new Date()) throw new GoneException("SETUP_FLOW_EXPIRED");
        if (ticket.actorId !== actor.id || !await this.grantCurrent(ticket)) throw new ForbiddenException("SETUP_ACCESS_DENIED");
        const metadata = ticket.result ?? {};
        if (typeof input.origin !== "string" || input.origin !== metadata.coreOrigin) throw new ForbiddenException("SETUP_CALLBACK_ORIGIN_INVALID");
        if (typeof input.csrfToken !== "string" || !same(token, input.csrfToken)) throw new ForbiddenException("SETUP_CSRF_INVALID");
        if (typeof input.credential !== "string" || !input.credential.length || input.credential.length > 8192 || input.credential.includes("\0"))
            throw new BadRequestException("SETUP_INPUT_INVALID");
        // 单次使用:认领成功才继续。失败后由调用方重新领取链接,不重放凭据。
        const claimed = await this.tickets.update({ id: ticket.id, state: "active" }, { state: "consumed", consumedAt: new Date() });
        if (!claimed.affected) throw new ConflictException("SETUP_COMMAND_IN_PROGRESS");
        await this.repositories.updateConnection(actor, ticket.connectionId, { credentialToken: input.credential });
        await this.repositories.probeConnection(actor, ticket.connectionId);
        await this.logs.createLog({ module: "managed-repository", action: "connection-reauthorization-stored",
            description: "Repository connection credential updated through browser enrollment", userId: actor.id, afterData: { connectionId: ticket.connectionId }, status: "success" });
        return { redirectUrl: String(metadata.returnUrl) };
    }
}
