import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { IsNull, LessThan, Repository } from "typeorm";
import { RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { DeployKey } from "@mosaic-base/repository-provider";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { SecretsService } from "../../secrets/secrets.service";
import { authorizedKeyBlob, toAuthorizedKeyLine } from "../codesource/ssh-public-key";
import { releaseAddress } from "../codesource/release-source";
import { CodeSourceEntity } from "../entities/code-source.entity";
import type { DeploySourceType } from "../contract/supplier-contract";
import { DeployTargetService } from "../targets/deploy-target.service";
import { ManagedRepositoriesService, mapRepositoryProviderError, RepositoryActor } from "./managed-repositories.service";
import { RepositoryGrantEntity, RepositoryGrantKeyEntity } from "./storage.entity";
import { databaseTransaction } from "../../../shared/database/transaction";

type CurrentRepository = Awaited<ReturnType<ManagedRepositoriesService["current"]>>;
const leaseMs = 60_000;
const leaseUntil = () => new Date(Date.now() + leaseMs);
const unique = (e: any) => ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(e?.driverError?.code ?? e?.code);
const fingerprint = (value: string) => createHash("sha256").update(authorizedKeyBlob(value)).digest("hex");

@Injectable()
export class RepositoryGrantsService {
    constructor(
        @InjectRepository(RepositoryGrantEntity) private readonly grants: Repository<RepositoryGrantEntity>,
        @InjectRepository(RepositoryGrantKeyEntity) private readonly keys: Repository<RepositoryGrantKeyEntity>,
        private readonly repositories: ManagedRepositoriesService,
        private readonly targets: DeployTargetService,
        private readonly secrets: SecretsService,
        private readonly logs: OperationLogService,
    ) {}

    async grant(actor: RepositoryActor, repositoryId: string, targetId: string) {
        const current = await this.repositories.current(actor, repositoryId);
        if (current.remote.archived) throw new BadRequestException("MANAGED_REPOSITORY_ARCHIVED");
        const target = await this.targets.get(targetId);
        if (target.state !== "active") throw new BadRequestException("TARGET_DISABLED");
        const grant = await this.reserveGrant(actor, current, String(target.targetId));
        return this.runLocked(grant.id, async (row, renew) => {
            if (row.state === "revoke-pending") throw new ConflictException("REPO_GRANT_REVOKE_PENDING");
            try {
                const key = await this.ensureKey(row);
                let remote = await this.findKey(current, key, renew);
                if (!remote) {
                    await renew();
                    try {
                        remote = await current.provider.addReadOnlyDeployKey(current.row.remoteId, {
                            title: key.title, publicKey: key.publicKey,
                        });
                    } catch (e) {
                        if (!(e instanceof RepositoryProviderError) || e.code !== "CONFLICT") throw e;
                        remote = await this.findKey(current, key, renew);
                        if (!remote) throw e;
                    }
                }
                await renew();
                const confirmed = await current.provider.getDeployKey(current.row.remoteId, remote.id);
                if (confirmed.id !== remote.id) throw new ConflictException("REPO_GRANT_REMOTE_KEY_CHANGED");
                this.requireOwnedKey(key, confirmed);

                const retainedVerification = row.state === "verified" && key.remoteKeyId === confirmed.id;
                await renew();
                await databaseTransaction(this.grants.manager, async manager => {
                    const saved = await manager.getRepository(RepositoryGrantEntity).update({ id: row.id, operationToken: row.operationToken }, {
                        state: retainedVerification ? "verified" : "registered", lastOperationCode: null,
                        verifiedAt: retainedVerification ? row.verifiedAt : null,
                    });
                    if (!saved.affected) throw new ConflictException("REPO_GRANT_OPERATION_IN_PROGRESS");
                    await manager.getRepository(RepositoryGrantKeyEntity).update(key.id, { remoteKeyId: confirmed.id, state: "registered" });
                });
            } catch (e) {
                await renew();
                await this.grants.update({ id: row.id, operationToken: row.operationToken }, {
                    state: "pending", verifiedAt: null, lastOperationCode: this.failureCode(e),
                });
                return mapRepositoryProviderError(e);
            }
            await this.audit(actor, "repository-key-registered", row.id);
            return this.view(await this.grants.findOneOrFail(row.id));
        });
    }

    async revoke(actor: RepositoryActor, repositoryId: string, grantId: string) {
        await this.repositories.requireVisibleRepository(actor, repositoryId);
        const grant = await this.grants.findOne({ id: grantId, repositoryId });
        if (!grant) throw new NotFoundException("REPO_GRANT_NOT_FOUND");
        return this.runLocked(grant.id, async (row, renew) => {
            if (row.state === "revoked") return this.view(row);
            await this.grants.update(row.id, { state: "revoke-pending", verifiedAt: null, lastOperationCode: null });
            const key = await this.keys.findOne({ grantId, version: row.currentVersion });
            try {
                if (key) {
                    const current = await this.repositories.current(actor, repositoryId, true);
                    const remote = await this.findKey(current, key, renew);
                    if (remote) {
                        if (key.remoteKeyId && key.remoteKeyId !== remote.id)
                            throw new ConflictException("REPO_GRANT_REMOTE_KEY_CHANGED");
                        await renew();
                        try { await current.provider.removeDeployKey(current.row.remoteId, remote.id); }
                        catch (e) {
                            if (!(e instanceof RepositoryProviderError) || e.code !== "NOT_ACCESSIBLE") throw e;
                            // A successful list below is necessary; 404 alone may hide missing access.
                        }
                        if (await this.findKey(current, key, renew))
                            throw new ServiceUnavailableException("REPO_GRANT_REVOKE_UNCONFIRMED");
                    }
                    await renew();
                    await this.keys.update(key.id, { state: "revoked" });
                }
                await this.grants.update(row.id, { state: "revoked", lastOperationCode: null });
                await this.audit(actor, "repository-key-revoked", grantId);
            } catch (e) {
                await renew();
                await this.grants.update(row.id, { lastOperationCode: this.failureCode(e) });
                await this.audit(actor, "repository-key-revoke-pending", grantId);
            }
            return this.view(await this.grants.findOneOrFail(row.id));
        });
    }

    async resolveReleaseSource(codeSourceId: string, targetId: string,
        declared: { type: string; url?: string; branch?: string }, caller: string): Promise<DeploySourceType | null> {
        const source = await this.grants.manager.getRepository(CodeSourceEntity).findOne({ codeSourceId });
        if (!source?.managedRepositoryId) return null;
        const current = await this.repositories.currentForRelease(source.managedRepositoryId);
        if (current.remote.archived || !current.remote.defaultBranch) throw new BadRequestException("MANAGED_REPOSITORY_NOT_RELEASABLE");
        const url = releaseAddress("git-deploykey", current.remote.sshUrl);
        if (declared.type !== "git-deploykey" || (declared.url && declared.url !== url))
            throw new BadRequestException("RELEASE_SOURCE_MISMATCH");
        const grant = await this.grants.findOne({ repositoryId: source.managedRepositoryId, targetId: String(targetId) });
        if (!grant || (grant.state !== "registered" && grant.state !== "verified") || grant.operationToken)
            throw new BadRequestException("MANAGED_REPOSITORY_GRANT_REQUIRED");
        const key = await this.keys.findOne({ grantId: grant.id, version: grant.currentVersion, state: "registered" });
        if (!key?.remoteKeyId) throw new BadRequestException("MANAGED_REPOSITORY_GRANT_REQUIRED");
        try { this.requireOwnedKey(key, await current.provider.getDeployKey(current.row.remoteId, key.remoteKeyId)); }
        catch (e) { return mapRepositoryProviderError(e); }
        const privateKey = await this.secrets.resolve(key.privateKeyRef, "default", "managed-repo-build:" + caller);
        return { type: "git-deploykey", url, branch: declared.branch ?? current.remote.defaultBranch,
            publicKey: key.publicKey, privateKey, managedKeyId: key.id };
    }

    async confirmedReleaseManifest(codeSourceId: string, branch: string, expectedSha?: string) {
        const source = await this.grants.manager.getRepository(CodeSourceEntity).findOne({ codeSourceId });
        if (!source?.managedRepositoryId) throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
        return this.repositories.releaseManifestForRelease(source.managedRepositoryId, branch, expectedSha);
    }

    async accessStatus(actor: RepositoryActor, codeSourceId: string, targetId: string) {
        const source = await this.grants.manager.getRepository(CodeSourceEntity).findOne({ codeSourceId });
        if (!source?.managedRepositoryId) return { state: "not-managed" };
        const repositoryId = source.managedRepositoryId;
        const grant = await this.grants.findOne({ repositoryId, targetId });
        const repository = (await this.repositories.listRepositories(actor, true)).find(item => item.id === repositoryId);
        return { state: grant?.operationToken ? "busy" : grant?.state ?? "missing", ...(repository ? { repositoryId } : {}) };
    }

    async confirmSuccessfulBuild(keyId: string, targetId: string) {
        const key = await this.keys.findOne({ id: keyId, state: "registered" });
        if (!key) return;
        await this.grants.update({ id: key.grantId, targetId: String(targetId), currentVersion: key.version, state: "registered",
            operationToken: IsNull() }, { state: "verified", verifiedAt: new Date(), lastOperationCode: null });
    }

    private async reserveGrant(actor: RepositoryActor, current: CurrentRepository, targetId: string) {
        return databaseTransaction(this.grants.manager, async manager => {
            const repositoryId = current.row.id;
            await this.repositories.lockBinding(manager, actor, repositoryId, { connectionId: current.connection.id, namespaceId: current.remote.namespace.id });
            const store = manager.getRepository(RepositoryGrantEntity);
            const existing = await store.findOne({ repositoryId, targetId });
            if (existing) {
                if (existing.state === "revoked") {
                    if (existing.operationToken && existing.operationUntil && existing.operationUntil > new Date())
                        throw new ConflictException("REPO_GRANT_OPERATION_IN_PROGRESS");
                    await store.update(existing.id, { currentVersion: existing.currentVersion + 1, state: "pending", verifiedAt: null });
                }
                return existing;
            }
            const row = store.create({ repositoryId, targetId, id: randomUUID(), state: "pending", currentVersion: 1, createdBy: actor.id });
            await store.insert(row);
            return row;
        });
    }

    private async runLocked<T>(id: string, operation: (row: RepositoryGrantEntity, renew: () => Promise<void>) => Promise<T>): Promise<T> {
        const token = randomUUID();
        const expires = leaseUntil();
        const initial = await this.grants.update({ id, operationToken: IsNull() }, { operationToken: token, operationUntil: expires });
        if (!initial.affected) {
            const takeover = await this.grants.update({ id, operationUntil: LessThan(new Date()) }, { operationToken: token, operationUntil: expires });
            if (!takeover.affected) throw new ConflictException("REPO_GRANT_OPERATION_IN_PROGRESS");
        }
        const renew = async () => {
            if (!(await this.grants.update({ id, operationToken: token }, { operationUntil: leaseUntil() })).affected)
                throw new ConflictException("REPO_GRANT_OPERATION_IN_PROGRESS");
        };
        try { return await operation(await this.grants.findOneOrFail({ id, operationToken: token }), renew); }
        finally { await this.grants.update({ id, operationToken: token }, { operationToken: null, operationUntil: null }); }
    }

    private async ensureKey(row: RepositoryGrantEntity) {
        const existing = await this.keys.findOne({ grantId: row.id, version: row.currentVersion });
        if (existing) return existing;
        const id = randomUUID();
        const title = "mosaic-" + row.id + "-v" + row.currentVersion;
        const pair = generateKeyPairSync("ed25519", {
            privateKeyEncoding: { type: "pkcs8", format: "pem" },
            publicKeyEncoding: { type: "spki", format: "pem" },
        });
        const publicKey = toAuthorizedKeyLine(pair.publicKey, title);
        const privateKeyRef = "repo-grant-keys/KEY_" + id.replace(/-/g, "").toUpperCase();
        await this.secrets.writeInternal(privateKeyRef, "default", pair.privateKey, "repo-grant:" + row.id);
        const key = this.keys.create({ id, grantId: row.id, version: row.currentVersion, title, publicKey,
            fingerprint: fingerprint(publicKey), privateKeyRef, state: "pending", remoteKeyId: null });
        try { await this.keys.insert(key); return key; }
        catch (e) { if (!unique(e)) throw e; return this.keys.findOneOrFail({ grantId: row.id, version: row.currentVersion }); }
    }

    private async findKey(current: CurrentRepository, key: RepositoryGrantKeyEntity, renew: () => Promise<void>) {
        let page: number | null = 1;
        for (let i = 0; page !== null && i < 100; i++) {
            await renew();
            const listed: { items: DeployKey[]; nextPage: number | null } = await current.provider.listDeployKeys(current.row.remoteId, page);
            const exact = listed.items.find(candidate => fingerprint(candidate.publicKey) === key.fingerprint);
            if (exact) return exact;
            page = listed.nextPage;
        }
        if (page !== null) throw new ServiceUnavailableException("REPO_GRANT_KEY_LIST_INCOMPLETE");
        return null;
    }

    private requireOwnedKey(key: RepositoryGrantKeyEntity, remote: DeployKey) {
        if (fingerprint(remote.publicKey) !== key.fingerprint || !remote.readOnly)
            throw new ConflictException("REPO_GRANT_KEY_NOT_READ_ONLY");
    }

    private failureCode(e: unknown) {
        if (e instanceof RepositoryProviderError) return e.code;
        return e instanceof Error && /^[A-Z][A-Z0-9_]{0,39}$/.test(e.message) ? e.message : "REPO_GRANT_UNCONFIRMED";
    }

    private view(row: RepositoryGrantEntity) {
        return { id: row.id, repositoryId: row.repositoryId, targetId: row.targetId, version: row.currentVersion,
            state: row.state, verifiedAt: row.verifiedAt, lastOperationCode: row.lastOperationCode };
    }

    private audit(actor: RepositoryActor, action: string, grantId: string) {
        return this.logs.createLog({ module: "managed-repository", action, description: action, userId: actor.id, afterData: { grantId } });
    }
}
