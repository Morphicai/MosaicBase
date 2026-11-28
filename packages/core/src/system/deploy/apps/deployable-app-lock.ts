import { NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { DeployableAppEntity } from "../entities/deployable-app.entity";

export function deploymentWriteLock(manager: EntityManager) {
    return ["mysql", "mariadb", "postgres"].includes(manager.connection.options.type)
        ? { lock: { mode: "pessimistic_write" as const } } : {};
}

/** Use within a transaction. Deployment reservations and removal acquire the app row first. */
export async function lockDeployableApp(manager: EntityManager, appId: string) {
    const app = await manager.getRepository(DeployableAppEntity).findOne({ where: { appId }, ...deploymentWriteLock(manager) });
    if (!app) throw new NotFoundException("APP_NOT_FOUND");
    return app;
}
