import type { EntityManager } from "typeorm";
import { ApplicationDeclarationEntity } from "../../service-ops/manifest/application-declaration.entity";
import type { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { deploymentWriteLock } from "../apps/deployable-app-lock";
import { DeployIntegrationEntity } from "../entities/deploy-integration.entity";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";

export const APPLICATION_OBSERVATION_INTERVAL_MS = 60_000;

export function applicationDeclarationWithProof(manager: EntityManager, serviceId: number, lock = false) {
    const query = manager.getRepository(ApplicationDeclarationEntity).createQueryBuilder("source")
        .addSelect("source.runtimeProof").where("source.serviceId = :serviceId", { serviceId });
    if (lock && deploymentWriteLock(manager).lock) query.setLock("pessimistic_write");
    return query.getOne();
}

/** Read the same release evidence for Portal readback and the Admin approval transaction. */
export async function applicationRuntimeEvidence(manager: EntityManager, service: ServiceRegistryEntity,
    source: ApplicationDeclarationEntity, lock = false, requireRuntimeProof = false, requireSettledRelease = false) {
    const baseline = { requiresVerification: false, verified: false, checkedAt: null as Date | null,
        deploymentId: null as string | null, targetId: null as string | null, sourceRevision: null as string | null };
    if (source.deploymentAttempt == null) return baseline;

    const attempts = manager.getRepository(DeploymentEntity);
    const rowLock = lock ? deploymentWriteLock(manager) : {};
    const releaseQuery = attempts.createQueryBuilder("release").addSelect("release.runtimeIdentityDigest")
        .where("release.deploymentId = :id", { id: source.deploymentAttempt });
    if (rowLock.lock) releaseQuery.setLock("pessimistic_write");
    const release = await releaseQuery.getOne();
    if (!release) return { ...baseline, requiresVerification: true };

    const evidence = { ...baseline, deploymentId: String(release.deploymentId), targetId: String(release.targetId),
        checkedAt: source.runtimeVerifiedAt, requiresVerification: requireRuntimeProof || release.expectedCommitSha != null || release.privateOriginUrl != null || source.origin !== service.baseUrl };
    if (!evidence.requiresVerification) return evidence;
    if (!service.enabled || service.manifestVersion !== 2 || source.error || !source.runtimeVerifiedAt || !source.runtimeProof ||
        source.runtimeProof !== release.runtimeIdentityDigest || source.candidate?.deploymentAttempt !== evidence.deploymentId ||
        source.candidate.sourceRevision !== source.revision || source.candidate.serviceRevision !== service.configurationRevision ||
        release.attemptPhase !== "healthy" || release.sourceFailureCode ||
        (release.expectedCommitSha != null && (!/^[0-9a-f]{40}$/.test(release.expectedCommitSha) ||
            release.sourceRevision !== release.expectedCommitSha))) return evidence;

    const owner = await manager.getRepository(DeployIntegrationEntity).findOne({ where: { directoryServiceId: service.id }, ...rowLock });
    if (!owner || String(owner.appId) !== String(release.appId) || owner.envName !== release.envName ||
        String(owner.deployedAttemptId) !== evidence.deploymentId) return evidence;
    const target = await manager.getRepository(DeployTargetEntity).findOne({ where: { targetId: release.targetId }, ...rowLock });
    if (target?.state !== "active" || !target.lastProbeOk) return evidence;
    if (release.privateOriginUrl && source.origin !== release.privateOriginUrl) return evidence;

    // A stable origin can switch releases before the supplier reports its rollout complete.
    if (requireSettledRelease && await attempts.createQueryBuilder("newer")
        .where("newer.appId = :appId AND newer.envName = :envName AND newer.deploymentId > :deploymentId", release)
        .andWhere("newer.attemptPhase NOT IN (:...settled)", { settled: ["failed", "cancelled"] })
        .select("newer.deploymentId").limit(1).getOne()) return evidence;

    const invalidation = attempts.createQueryBuilder("attempt")
        .where("attempt.appId = :appId AND attempt.envName = :envName AND attempt.targetId = :targetId", {
            appId: release.appId, envName: release.envName, targetId: release.targetId,
        }).orderBy("COALESCE(attempt.runtime_invalidated_at, attempt.created_at)", "DESC").limit(1);
    if (rowLock.lock) invalidation.setLock("pessimistic_write");
    const latest = await invalidation.getOne();
    const invalidatedAt = Math.max(target.runtimeInvalidatedAt?.getTime() ?? 0,
        (latest?.runtimeInvalidatedAt ?? latest?.createdAt)?.getTime() ?? 0);
    const checkedAt = source.runtimeVerifiedAt.getTime();
    const age = Date.now() - checkedAt;
    const verified = checkedAt > invalidatedAt && age >= 0 && age <= 2 * APPLICATION_OBSERVATION_INTERVAL_MS;
    return { ...evidence, verified, sourceRevision: verified ? release.sourceRevision : null };
}
