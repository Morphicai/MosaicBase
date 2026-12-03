import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { Connection } from "typeorm";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { NotificationInvitationModeEntity } from "./notification-invitation.entity";
import { NotificationScenesService } from "./notification-scenes.service";
import { messageObject } from "./notification-render";

export const INVITATION_SCENE = "admin-invitation";
export const INVITATION_CODE_SCENE = "admin-invitation-verification";

@Injectable()
export class NotificationInvitationsService {
    constructor(@InjectConnection() private readonly db: Connection, private readonly scenes: NotificationScenesService,
        private readonly logs: OperationLogService) {}

    current() {
        return serializeSqliteTransaction(this.db, () => this.db.manager.findOneOrFail(NotificationInvitationModeEntity, "default"));
    }

    async change(raw: unknown, actor: string, legacyReady: boolean) {
        const body = messageObject(raw, ["mode", "revision"]);
        const mode = body.mode;
        if (mode !== "legacy" && mode !== "message-center") throw new BadRequestException("INVALID_INVITATION_DELIVERY_MODE");
        if (mode === "legacy" && !legacyReady) throw new ServiceUnavailableException("INVITATION_LEGACY_SMTP_UNAVAILABLE");
        const revision = body.revision;
        if (!Number.isSafeInteger(revision) || Number(revision) < 1) throw new BadRequestException("INVALID_INVITATION_DELIVERY_REVISION");
        const checks = mode === "message-center" ? await this.plans([INVITATION_SCENE, INVITATION_CODE_SCENE]) : [];
        const next = { id: "default", mode, revision: Number(revision) + 1 };
        await databaseTransaction(this.db.manager, async manager => {
            for (const plan of checks) await plan.assertCurrent(manager);
            const result = await manager.update(NotificationInvitationModeEntity, { id: next.id, revision: Number(revision) },
                { mode, revision: next.revision });
            if (result.affected !== 1) throw new ConflictException("INVITATION_DELIVERY_CONFIGURATION_CHANGED");
        });
        await this.logs.createLog({
            module: "messaging", action: "invitation-delivery-mode-changed", description: "Invitation delivery mode changed",
            userId: actor, afterData: { mode, revision: next.revision },
        });
        return next;
    }

    async ready(sceneKey: typeof INVITATION_SCENE | typeof INVITATION_CODE_SCENE) {
        await this.plans([sceneKey]);
    }

    async deliver(sceneKey: typeof INVITATION_SCENE | typeof INVITATION_CODE_SCENE, idempotencyKey: string,
        recipient: string, locale: string | null, value: string) {
        const result = await this.scenes.dispatch({
            origin: "auth", sourceId: sceneKey, sceneKey, idempotencyKey, recipient, locale: locale ?? undefined,
            variables: sceneKey === INVITATION_SCENE ? { invitationUrl: value } : { verificationCode: value },
            deadlineAtMs: Date.now() + 8_000,
        });
        if (!result.accepted) {
            if (result.state === "unknown" || result.state === "received") throw new InvitationDeliveryUnconfirmed();
            throw new ServiceUnavailableException("INVITATION_DELIVERY_FAILED");
        }
    }

    private async plans(keys: string[]) {
        try {
            const plans = [];
            for (const key of keys) plans.push(await this.scenes.checkAuthRoute(key));
            return plans;
        } catch {
            throw new ServiceUnavailableException({ code: "INVITATION_SCENE_UNAVAILABLE", message: "INVITATION_SCENE_UNAVAILABLE" });
        }
    }
}

export class InvitationDeliveryUnconfirmed extends ServiceUnavailableException {
    constructor() { super({ code: "INVITATION_DELIVERY_UNCONFIRMED", message: "INVITATION_DELIVERY_UNCONFIRMED" }); }
}
