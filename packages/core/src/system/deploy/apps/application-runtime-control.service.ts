import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { IsNull, Not, Repository } from "typeorm";
import { matches } from "@mosaic-base/permission";
import { databaseTransaction } from "../../../shared/database/transaction";
import { lockDeployableApp } from "./deployable-app-lock";
import { UserType } from "../../../shared/enums/user.enum";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { DeployTargetService } from "../targets/deploy-target.service";
import { DeploymentOrchestrationService, DeployActor } from "../orchestration/deployment-orchestration.service";
import { PermService } from "../../perm/perm.service";

export type RuntimeAction = "start" | "stop" | "restart";
export interface RuntimeControlInput { appId: string; envName: string; targetId: string; }

/** Controls one existing supplier instance without creating a release or changing integration state. */
@Injectable()
export class ApplicationRuntimeControlService {
    constructor(
        @InjectRepository(DeployableAppEntity) private readonly apps: Repository<DeployableAppEntity>,
        @InjectRepository(DeployTargetEntity) private readonly targets: Repository<DeployTargetEntity>,
        @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
        private readonly registry: DeployDriverRegistry,
        private readonly targetService: DeployTargetService,
        private readonly permissions: PermService,
        private readonly orchestration: DeploymentOrchestrationService,
    ) {}

    async execute(actor: DeployActor, input: RuntimeControlInput, action: RuntimeAction) {
        const app = await this.apps.findOne({ where: { appId: input.appId } });
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        const required = `deploy:${input.envName}:${app.name}`;
        const held = await this.permissions.findUserPermissionCodes(actor.id, actor.type ?? UserType.ORDINARY_USER);
        if (!held.some(permission => matches(permission, required)))
            throw new ForbiddenException({ code: "DEPLOYMENT_ACCESS_DENIED", message: "DEPLOYMENT_ACCESS_DENIED" });
        if (await this.deployments.count({ appId: app.appId, envName: input.envName, activeKey: Not(IsNull()) }))
            throw new ConflictException("DEPLOYMENT_IN_PROGRESS");

        const deployment = await this.deployments.findOne({
            where: { appId: app.appId, envName: input.envName, targetId: input.targetId, supplierAppId: Not(IsNull()) },
            order: { deploymentId: "DESC" },
        });
        if (!deployment?.supplierAppId) throw new NotFoundException("RUNTIME_INSTANCE_NOT_FOUND");
        const target = await this.targets.findOne({ where: { targetId: input.targetId } });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        if (target.state !== "active") throw new BadRequestException("TARGET_DISABLED");
        if (!target.lastProbeOk) throw new BadRequestException("TARGET_UNREACHABLE");
        const driver = this.registry.get(target.driverKey);
        if (!driver) throw new BadRequestException("UNKNOWN_DRIVER");
        const config = await this.targetService.driverTarget(target, `runtime-${action}:${app.name}:${input.envName}`);
        const handle = { supplierAppId: deployment.supplierAppId, url: deployment.resolvedUrl };
        const invalidate = () => databaseTransaction(this.deployments.manager, async manager => {
            // Approval holds the app lock while checking all invalidation events for this target.
            await lockDeployableApp(manager, app.appId);
            deployment.runtimeInvalidatedAt = new Date();
            await manager.getRepository(DeploymentEntity).update(deployment.deploymentId, { runtimeInvalidatedAt: deployment.runtimeInvalidatedAt });
        });
        await invalidate();
        try {
            await driver[action](config, handle);
        } catch {
            await invalidate();
            // The supplier may have accepted the action before its response was lost.
            throw new ConflictException({
                code: "RUNTIME_ACTION_UNCONFIRMED", message: "RUNTIME_ACTION_UNCONFIRMED",
                details: { deploymentId: String(deployment.deploymentId) },
            });
        }

        await invalidate();
        let fresh = true;
        try {
            fresh = await this.orchestration.refreshSettledRuntime(deployment, target);
        } catch {
            fresh = false;
            deployment.isStale = true;
            await this.deployments.update(deployment.deploymentId, { isStale: true });
        }
        const current = await this.deployments.findOneOrFail(deployment.deploymentId);
        return {
            accepted: true as const,
            action,
            fresh,
            deploymentId: String(deployment.deploymentId),
            deployment: this.orchestration.sanitize(current),
        };
    }
}
