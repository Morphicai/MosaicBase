import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type { SecretsService } from "../../secrets/secrets.service";
import type { DeployableAppEntity } from "../entities/deployable-app.entity";
import type { AppManifest } from "../manifest/manifest";

export function applicationSecretLocation(appId: string, key: string) {
    const id = String(appId);
    const digest = createHash("sha256").update(key).digest("hex");
    // The storage key starts with a letter and fits the existing cipher and database constraints.
    const ref = `app-env-${id}/K${digest.slice(0, 63)}`;
    return { ref, caller: `application-env:${id}`, owner: { type: "application-env", id } };
}

export function assertDeclaredApplicationSecret(app: DeployableAppEntity, env: string, key: string) {
    const manifest = JSON.parse(app.manifestJson) as AppManifest;
    if (!Object.hasOwn(manifest.domains, env)) throw new BadRequestException("DEPLOY_ENV_NOT_DECLARED");
    if (!Object.hasOwn(manifest.env, key) || manifest.env[key].kind !== "secret")
        throw new BadRequestException("ENV_NOT_SECRET_KIND");
}


export async function storeApplicationSecret(secrets: SecretsService, manager: EntityManager, app: DeployableAppEntity,
    env: string, key: string, value: unknown) {
    assertDeclaredApplicationSecret(app, env, key);
    if (typeof value !== "string" || !value.length || value.length > 8192 || value.includes("\0"))
        throw new BadRequestException("INVALID_SECRET_VALUE");
    const { ref, caller, owner } = applicationSecretLocation(app.appId, key);
    return secrets.writeInternal(ref, env, value, caller, manager, owner);
}
