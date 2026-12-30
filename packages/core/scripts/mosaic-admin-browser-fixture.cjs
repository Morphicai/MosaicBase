// Full TypeScript emit preserves imported type aliases in TypeORM metadata.
// Existing API-wide diagnostics are logged separately; this fixture validates runtime behavior.
const compiled = process.env.MOSAIC_ACCEPTANCE_COMPILED === "true";
if (!compiled) require("ts-node").register({ transpileOnly: false, logError: true });
const requireCore = (file) => require((compiled ? "../dist/src/" : "../src/") + file);
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
// Acceptance owns its complete environment; never load a maintainer's dotenv files.
const { ConfigModule } = require("@nestjs/config");
const originalForRoot = ConfigModule.forRoot;
ConfigModule.forRoot = function (options) { return originalForRoot.call(this, { ...options, ignoreEnvFile: true }); };
const localMedia = true;
const retainedDirectory = process.env.MOSAIC_ACCEPTANCE_DATA_DIR;
if (retainedDirectory && (!path.basename(retainedDirectory).startsWith("mosaic-storage-recovery-") || !fs.realpathSync(retainedDirectory).startsWith(fs.realpathSync(os.tmpdir()) + path.sep) || fs.readFileSync(path.join(retainedDirectory, ".acceptance-owner"), "utf8") !== String(process.ppid))) throw Error("Recovery fixture requires its parent's isolated temporary directory");
if (retainedDirectory) fs.mkdirSync(path.join(retainedDirectory, "media"), { recursive: true });
const mediaRoot = retainedDirectory ? fs.realpathSync(path.join(retainedDirectory, "media")) : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mosaic-media-local-")));
if (mediaRoot) { process.env.REACT_APP_FILE_API_PREFIX = "/api/proxy/file/"; process.env.STORAGE_DATA_DIR = mediaRoot; process.env.STORAGE_SIGN_SECRET = crypto.randomBytes(32).toString("hex"); }
process.env.NODE_ENV = "e2e";
process.env.DATABASE_PROVIDER = "sqlite";
process.env.SQLITE_DATABASE_PATH = retainedDirectory ? path.join(retainedDirectory, "core.sqlite") : path.join(os.tmpdir(), "mosaic-admin-browser-" + process.pid + ".sqlite");
process.env.CACHE_PROVIDER = "memory";
process.env.STORAGE_PROVIDER = "local";
process.env.AUTH_SECRET_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
process.env.TEST_MODE = "true";
process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
process.env.SERVICE_TOKEN_SECRET = crypto.randomBytes(32).toString("hex");
// Scoped v1 manifest reads use the authenticated internal Gateway path.
process.env.MOSAIC_INTERNAL_CALL_SECRET = crypto.randomBytes(32).toString("hex");
const siteMenuAcceptance = process.env.MOSAIC_ACCEPTANCE_PHASE === "menu";
const independentAppAcceptance = process.env.MOSAIC_ACCEPTANCE_PHASE === "app";
const usesRegistryArtifacts = siteMenuAcceptance || independentAppAcceptance;
if (usesRegistryArtifacts) {
    process.env.MOSAIC_MF_WORKSPACE_ROOT = path.resolve(__dirname, "../../..");
    process.env.MOSAIC_MF_STORE = path.join(mediaRoot, "mf-artifacts");
    delete process.env.MOSAIC_MF_OFFICIAL_ROOT;
}
if (independentAppAcceptance) {
    process.env.MOSAIC_MF_EXTENSIONS = "true";
    process.env.MOSAIC_MF_NODE_EXTENSIONS = "true";
}
process.env.BACKUP_ENCRYPTION_SECRET = crypto.randomBytes(32).toString("hex");
process.env.LOG_DIR = path.join(retainedDirectory || os.tmpdir(), "mosaic-admin-browser-log-" + process.pid);
const { Test } = require("@nestjs/testing");
const { ValidationPipe } = require("@nestjs/common");
const { Connection } = require("typeorm");
const { JwtService } = require("@nestjs/jwt");
const { AppModule } = requireCore("app.module");
const { SetupService } = requireCore("system/setup/setup.service");
const { ServiceManifestService } = requireCore("system/service-ops/manifest/service-manifest.service");
const { ServiceInstallReconcilerService } = requireCore("system/service-ops/service-install-reconciler.service");
const { UserEntity } = requireCore("system/user/user.entity");
const { UserRoleEntity } = requireCore("system/user/user-role.entity");
const { UserService } = requireCore("system/user/user.service");
const { RoleService } = requireCore("system/role/role.service");
const { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } = requireCore("shared/testing/credentials");
let app, editor, editorRole, originalStatus, authReviewFixture, restoreSiteReads;
async function close() {
    if (app) { await app.close(); app = undefined; }
    if (retainedDirectory) return; // Only the owning parent removes retained crash-test data.
    for (const suffix of ["", "-shm", "-wal", "-journal"])
        try {
            fs.unlinkSync(process.env.SQLITE_DATABASE_PATH + suffix);
        } catch {}
    if (mediaRoot) fs.rmSync(mediaRoot, { recursive: true, force: true });
}
async function start(port = 0) {
    if (localMedia && requireCore("system/oss/config/config-loader").ConfigLoader.getStorageProvider() !== "local") throw Error("Rebuild Core: local-media acceptance requires the actual local default before boot");
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    await module.get(Connection).runMigrations({ transaction: "each" });
    // L2 service installation is outside this browser fixture. No remote writes.
    const originalFetch = module.get(ServiceManifestService).fetchOne.bind(module.get(ServiceManifestService));
    module.get(ServiceManifestService).fetchOne = async (row) =>
        row.key.startsWith("audit-") ? originalFetch(row) : { kind: "failed", reason: "L2 fixture excluded" };
    const originalReconcile = module
        .get(ServiceInstallReconcilerService)
        .reconcileOne.bind(module.get(ServiceInstallReconcilerService));
    module.get(ServiceInstallReconcilerService).reconcileOne = async (row, options) =>
        row.key.startsWith("audit-") ? originalReconcile(row, options) : {};
    app = module.createNestApplication(undefined, { bodyParser: false });
    app.useLogger(false);
    const { mountGateway } = requireCore("system/gateway/http-gateway");
    const { GatewayService } = requireCore("system/gateway/gateway.service");
    const { SiteLoginService } = requireCore("system/site-login/site-login.service");
    mountGateway(app.getHttpAdapter().getInstance(), module.get(GatewayService), undefined, module.get(SiteLoginService));
    if (usesRegistryArtifacts) {
        const { mountRegistryAssets } = requireCore("system/federation/registry-assets");
        const { CapabilityRegistry } = requireCore("system/federation/capability-registry.service");
        const { CapabilityArtifacts } = requireCore("system/federation/capability-artifacts");
        const { CapabilityIdentity, mfCredentialHeader } = requireCore("system/federation/capability-identity.service");
        const mfIdentity = module.get(CapabilityIdentity);
        mountRegistryAssets(app.getHttpAdapter().getInstance(), module.get(CapabilityRegistry), module.get(CapabilityArtifacts), async (request, asset) => {
            const allowed = new Set(await mfIdentity.consumer(request.headers[mfCredentialHeader]));
            return asset.capabilities.length > 0 && asset.capabilities.every(id => allowed.has(id));
        });
    }
    app.use(require("express").json({ limit: "2mb" }));
    app.use(require("express").urlencoded({ extended: true }));
    app.use(require("cookie-parser")());
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.listen(port, "127.0.0.1");
    process.env.GATEWAY_PUBLIC_ORIGIN = "http://127.0.0.1:" + app.getHttpServer().address().port;
    process.env.AUTH_PUBLIC_ORIGIN = process.env.GATEWAY_PUBLIC_ORIGIN;
    if (usesRegistryArtifacts) process.env.MOSAIC_API_URL = process.env.GATEWAY_PUBLIC_ORIGIN + "/api";
}
(async () => {
    await start();
    process.send({ type: "ready", port: app.getHttpServer().address().port });
    process.on("message", async (message) => {
        try {
            let data = {};
            const connection = app.get(Connection),
                users = app.get(UserService),
                roles = app.get(RoleService);
            const admin = await connection.getRepository(UserEntity).findOne({ account: TEST_ADMIN_ACCOUNT });
            if (message.action === "restart") {
                if (!localMedia) throw Error("Restart is only available for the isolated local-media run");
                const port = app.getHttpServer().address().port;
                await app.close(); app = undefined;
                await start(port);
                data = { port };
            } else if (message.action === "site-read-unavailable") {
                restoreSiteReads?.();
                restoreSiteReads = undefined;
                if (message.unavailable) {
                    const site = app.get(requireCore("system/site/site.service").SiteService);
                    const getResolved = site.getResolved, enabledLanguages = site.enabledLanguages;
                    const unavailable = async () => { throw Error("Fixture site configuration unavailable"); };
                    site.getResolved = site.enabledLanguages = unavailable;
                    restoreSiteReads = () => { site.getResolved = getResolved; site.enabledLanguages = enabledLanguages; };
                }
            } else if (message.action === "auth-review-fixture") {
                if (authReviewFixture) throw Error("Review fixture already exists");
                const { AuthRealmEntity } = requireCore("system/client-auth/entities/auth-realm.entity");
                const { ClientUserEntity } = requireCore("business/client-user/entities/client-user.entity");
                const { AuthAccountIdentifierEntity } = requireCore("system/client-auth/entities/auth-account-identifier.entity");
                const { AuthIdentifierAuditEntity } = requireCore("system/client-auth/entities/auth-identifier-audit.entity");
                const realm = await connection.getRepository(AuthRealmEntity).findOne({ realmKey: message.realmKey });
                const clients = connection.getRepository(ClientUserEntity);
                const actor = await clients.findOne({ userId: message.actorUserId });
                if (!realm) throw Error("Review fixture project is missing");
                if (!actor) throw Error("Review fixture actor is missing");
                const owner = await clients.save(clients.create({ username: "audit_owner_" + crypto.randomUUID().slice(0, 8), nickname: "Audit fixture owner" }));
                const digest = crypto.randomBytes(32).toString("hex"), domainId = String(realm.identityDomainId);
                const identifiers = connection.getRepository(AuthAccountIdentifierEntity);
                const identifier = await identifiers.save(identifiers.create({ identityDomainId: domainId, userId: owner.userId, identifierKind: "email", lookupDigest: digest, lookupKeyVersion: 1, encryptedValue: null, proofSource: "fixture", proofMethod: "fixture", verifiedAt: new Date() }));
                const audits = connection.getRepository(AuthIdentifierAuditEntity), ids = [];
                for (let i = 0; i < 2; i++) {
                    const row = await audits.save(audits.create({ identityDomainId: domainId, identifierKind: "email", lookupDigest: digest, actorUserId: actor.userId, ownerUserId: owner.userId, action: "dispute_opened", reason: "fixture_conflict" }));
                    ids.push(String(row.identifierAuditId));
                }
                authReviewFixture = { ids, identifierId: String(identifier.accountIdentifierId), ownerUserId: owner.userId, actorUserId: actor.userId };
                data = authReviewFixture;
            } else if (message.action === "auth-review-state") {
                if (!authReviewFixture) throw Error("Review fixture is missing");
                const { AuthAccountIdentifierEntity } = requireCore("system/client-auth/entities/auth-account-identifier.entity");
                const { AuthIdentifierAuditEntity } = requireCore("system/client-auth/entities/auth-identifier-audit.entity");
                const identifier = await connection.getRepository(AuthAccountIdentifierEntity).findOne({ accountIdentifierId: authReviewFixture.identifierId });
                const reviews = await connection.getRepository(AuthIdentifierAuditEntity).find({ where: { action: "dispute_reviewed" } });
                data = { ownerUserId: identifier.userId, reviews: reviews.filter(row => authReviewFixture.ids.includes(String(row.relatedAuditId))).map(row => ({ id: String(row.relatedAuditId), decision: row.reason, adminActorId: row.adminActorId })) };
            } else if (message.action === "storage-block") {
                const { StorageRegistry } = requireCore("system/oss/storage-registry.service");
                const registry = app.get(StorageRegistry), acquire = registry.acquire.bind(registry);
                let blocked = false;
                registry.acquire = async (...args) => {
                    const lease = await acquire(...args), driver = Object.create(lease.driver), kind = args[2];
                    const method = message.mode === "upload" ? "put" : "delete";
                    driver[method] = async input => {
                        if (!blocked && kind === "thumbnail") { blocked = true; process.send({ type: "storage-blocked", mode: message.mode }); await new Promise(() => {}); }
                        return lease.driver[method](input);
                    };
                    return { ...lease, driver };
                };
            } else if (message.action === "storage-fail-next-delete") {
                const { StorageRegistry } = requireCore("system/oss/storage-registry.service");
                const registry = app.get(StorageRegistry), acquire = registry.acquire.bind(registry);
                let remaining = true;
                registry.acquire = async (...args) => {
                    const lease = await acquire(...args), driver = Object.create(lease.driver);
                    driver.delete = async input => { if (remaining) { remaining = false; throw Error("Synthetic storage deletion denied"); } return lease.driver.delete(input); };
                    return { ...lease, driver };
                };
            } else if (message.action === "storage-expire-lease") {
                const { StorageOperation } = requireCore("system/oss/storage.entity");
                const { StorageOperationService } = requireCore("system/oss/storage-operation.service");
                await connection.getRepository(StorageOperation).update(message.operationId, { leaseUntil: Date.now() - 1, nextAttemptAt: 0 });
                await app.get(StorageOperationService).recoverRound();
            } else if (message.action === "storage-legacy-fixture") {
                if (!mediaRoot) throw Error("Isolated local media is required");
                const { StorageConnection } = requireCore("system/oss/storage.entity");
                const { OssEntity } = requireCore("system/oss/oss.entity");
                const { publicFileUrl } = requireCore("system/oss/file-key");
                const storage = await connection.getRepository(StorageConnection).findOneOrFail(message.storageId ? { storageId: message.storageId } : { provider: "local" });
                const bytes = Buffer.from(message.bytes, "base64"), objectKey = message.objectKey || "legacy/" + crypto.randomUUID(), fileKey = "legacy/中文/%2F/" + crypto.randomUUID();
                if (storage.provider === "local") {
                    fs.mkdirSync(path.join(mediaRoot, "legacy"), { recursive: true });
                    fs.writeFileSync(path.join(mediaRoot, objectKey), bytes, { mode: 0o600 });
                }
                const file = await connection.getRepository(OssEntity).save({ status: "unbound", storageId: null, ownerKind: null, ownerRealm: null, userId: String(admin.id), userAccount: admin.account, accessType: "public", url: publicFileUrl(fileKey), thumbnail_url: "", ossKey: fileKey, fileKey, originalName: "legacy.png", size: bytes.length, type: "image/png", business: "legacy", location: "", storageProvider: storage.provider });
                data = { fileId: file.id, storageId: storage.storageId, fileKey, url: file.url, objectKey, size: bytes.length, checksum: crypto.createHash("sha256").update(bytes).digest("hex"), mediaRoot, databasePath: process.env.SQLITE_DATABASE_PATH };
            } else if (message.action === "media-inventory") {
                if (!mediaRoot) throw Error("Local media is not configured");
                const files = [];
                const visit = directory => { for (const entry of fs.readdirSync(directory, { withFileTypes: true })) { const file = path.join(directory, entry.name); if (entry.isDirectory()) visit(file); else if (entry.isFile()) { const bytes = fs.readFileSync(file); files.push({ key: path.relative(mediaRoot, file).split(path.sep).join("/"), size: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") }); } } };
                visit(mediaRoot);
                const { MediaObject } = requireCore("system/oss/storage.entity");
                const objects = await connection.getRepository(MediaObject).find();
                data = { provider: "LocalStorageService", root: mediaRoot, files, objects: objects.map(({ fileId, variant, fileKey, objectKey }) => ({ fileId, variant, fileKey, objectKey })) };
            } else if (message.action === "deploy-fixture-url") {
                const url = new URL(message.url);
                if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw Error("Deployment fixture requires a loopback app");
                const registry = app.get(requireCore("system/deploy/contract/driver-registry").DeployDriverRegistry);
                const fake = registry.get("fake");
                const managedUrl = message.managedUrl ? new URL(message.managedUrl) : url;
                if (managedUrl.protocol !== "http:" || managedUrl.hostname !== "127.0.0.1" || !managedUrl.port) throw Error("Managed fixture requires a loopback app");
                const stagingUrl = message.stagingUrl ? new URL(message.stagingUrl) : url;
                if (stagingUrl.protocol !== "http:" || stagingUrl.hostname !== "127.0.0.1" || !stagingUrl.port) throw Error("Staging fixture requires a loopback app");
                fake.readUrl = async (_target, handle) => handle.supplierAppId === "fake-managed-demo-prod" ? managedUrl.origin :
                    handle.supplierAppId === "fake-release-demo-staging" ? stagingUrl.origin : url.origin;
                if (/^[a-f0-9]{40}$/.test(message.sourceRevision ?? "")) {
                    const readDeployment = fake.readDeployment.bind(fake);
                    fake.readDeployment = async (...args) => {
                        if (args[1].supplierAppId === message.unconfirmedAppId) return { state: "unknown" };
                        const result = await readDeployment(...args);
                        return result.state === "succeeded" ? { ...result, sourceRevision: message.sourceRevision } : result;
                    };
                }
            } else if (message.action === "notes-managed-release") {
                const url = new URL(message.origin);
                if (!independentAppAcceptance || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
                    !/^deploy-[a-f0-9]{40}$/.test(message.serviceKey) || !/^[a-f0-9]{64}$/.test(message.proof))
                    throw Error("Managed Notes requires the isolated application fixture");
                const { ApplicationDiscoveryService, digestDeploymentIdentity } = requireCore("system/service-ops/manifest/application-discovery.service");
                const { ServiceRegistryService } = requireCore("system/service-ops/service-registry.service");
                const { DeployableAppEntity } = requireCore("system/deploy/entities/deployable-app.entity");
                const { DeployTargetEntity } = requireCore("system/deploy/entities/deploy-target.entity");
                const { DeploymentEntity } = requireCore("system/deploy/entities/deployment.entity");
                const { DeployIntegrationEntity } = requireCore("system/deploy/entities/deploy-integration.entity");
                const registry = app.get(ServiceRegistryService), discovery = app.get(ApplicationDiscoveryService);
                const service = await registry.getRawByKey(message.serviceKey) ?? await registry.upsert(message.serviceKey,
                    { name: "Managed Mosaic Notes fixture", baseUrl: url.origin, entryType: "none", trustLevel: "third-party", grants: [] },
                    admin.account, { expectedRevision: 0 });
                const id = service.id;
                const digest = digestDeploymentIdentity(message.proof);
                const revision = digest.slice(0, 40);
                await connection.transaction(async manager => {
                    const integrations = manager.getRepository(DeployIntegrationEntity);
                    const existing = await integrations.findOne({ directoryServiceId: id });
                    const managed = existing ?? await manager.getRepository(DeployableAppEntity).save({
                        name: "Notes browser fixture", codeSourceId: "1", repoRef: "fixture", manifestJson: "{}", manifestDigest: digest,
                    });
                    const targets = manager.getRepository(DeployTargetEntity);
                    const target = await targets.findOne({ name: "Managed Notes fixture target" }) ?? await targets.save({
                        name: "Managed Notes fixture target", baseUrl: "http://127.0.0.1:1", driverKey: "fake",
                        credentialRef: "fixture", state: "active", lastProbeOk: true,
                    });
                    const release = await manager.getRepository(DeploymentEntity).save({
                        appId: managed.appId, targetId: target.targetId, envName: "dev", attemptPhase: "healthy",
                        expectedCommitSha: revision, sourceRevision: revision, runtimeIdentityDigest: digest,
                        runtimeInvalidatedAt: new Date(Date.now() - 1000),
                    });
                    if (existing) await integrations.update({ directoryServiceId: id }, { deployedAttemptId: release.deploymentId });
                    else await integrations.save({ appId: managed.appId, envName: "dev", directoryServiceId: id,
                        deployedAttemptId: release.deploymentId });
                    await discovery.configure(manager, id, url.origin, {
                        deploymentAttempt: String(release.deploymentId), runtimeProof: digest,
                    });
                });
                await discovery.observe(id);
                data = await discovery.status(message.serviceKey);
            } else if (message.action === "notes-managed-expire-proof") {
                if (!independentAppAcceptance || !/^deploy-[a-f0-9]{40}$/.test(message.serviceKey))
                    throw Error("Managed Notes requires the isolated application fixture");
                const { ServiceRegistryService } = requireCore("system/service-ops/service-registry.service");
                const { ApplicationDeclarationEntity } = requireCore("system/service-ops/manifest/application-declaration.entity");
                const service = await app.get(ServiceRegistryService).getRawByKey(message.serviceKey);
                await connection.getRepository(ApplicationDeclarationEntity).update({ serviceId: service.id }, { runtimeVerifiedAt: new Date(1) });
            } else if (message.action === "deploy-fixture-service-token") {
                const { ServiceTokenService } = requireCore("system/auth/service-token.service");
                data = { token: app.get(ServiceTokenService).issue("deploy-release-demo-prod") };
            } else if (message.action === "commerce-path-acceptance") {
                if (!siteMenuAcceptance || process.env.MOSAIC_ACCEPTANCE_COMMERCE_HANDOFF !== "true")
                    throw Error("Commerce path handoff requires the isolated acceptance fixture");
                const run = require("./commerce-path-acceptance.cjs");
                data = await run(app, connection, requireCore, message);
            } else if (message.action === "service-identity") {
                data = {
                    secret: requireCore("system/auth/service-token.service").deriveServiceSecret(
                        process.env.SERVICE_TOKEN_SECRET,
                        message.serviceKey,
                    ),
                };
            } else if (message.action === "fetch-manifest") {
                data = await app
                    .get(ServiceManifestService)
                    .fetchOne(
                        await app
                            .get(requireCore("system/service-ops/service-registry.service").ServiceRegistryService)
                            .getRawByKey(message.key),
                    );
            } else if (message.action === "probe") {
                await app
                    .get(requireCore("system/service-ops/service-probe.service").ServiceProbeService)
                    .probeAll();
            } else if (message.action === "prepare") {
                const role = await roles.create({ name: "Mosaic Editor", remark: "Browser acceptance" });
                editorRole = String(role.data.id);
                const grant = await roles.updatePerms(editorRole, ["platform:content:read"], admin);
                if (grant.code !== 200) throw Error("grant failed");
                const result = await users.create({
                    account: "mosaic-editor",
                    fullName: "Mosaic Editor",
                    password: TEST_ADMIN_PASSWORD,
                    email: "editor@mosaic.test",
                    phoneNum: "13900000001",
                });
                if (result.code !== 200) throw Error("editor fixture failed");
                editor = String(result.data.id);
                await connection.getRepository(UserRoleEntity).save({ userId: editor, roleId: editorRole });
                data = { editorAccount: "mosaic-editor", editorId: editor, adminId: String(admin.id) };
            } else if (message.action === "permissions") {
                const grant = await roles.updatePerms(editorRole, message.perms, admin);
                if (grant.code !== 200) throw Error("grant failed");
            } else if (message.action === "disable") {
                await connection.getRepository(UserEntity).update(editor, { status: 0 });
            } else if (message.action === "status-fault") {
                const service = app.get(SetupService);
                if (message.enabled) {
                    originalStatus = service.checkInitializationStatus.bind(service);
                    service.checkInitializationStatus = async () => {
                        throw Error("fixture status failure");
                    };
                } else if (originalStatus) service.checkInitializationStatus = originalStatus;
            } else if (message.action === "expired-embed-token") {
            data = { token: app.get(JwtService).sign({id:String(admin.id),mosaicEmbed:{ownerKey:message.key,serviceKey:message.key,scope:message.scope}}, {expiresIn:-1,audience:'mosaic-embed:'+message.key}) };
            } else if (message.action === "admin-algorithm-fixture") {
                const { AdminSessionService } = requireCore("system/user/admin-session.service");
                const issued = await app.get(AdminSessionService).create(String(admin.id), admin.credentialVersion);
                const { iat, exp, ...identity } = users.jwtService.decode(issued.accessToken.replace(/^Bearer /, ""));
                // Only this isolated IPC fixture can use the actual admin signer; no secret is exported.
                data = {
                    accepted: issued.accessToken,
                    differentAlgorithm: "Bearer " + users.jwtService.sign(identity, { algorithm: "HS512" }),
                };
            } else if (message.action === "expired-client-access") {
                // Isolated acceptance only: re-sign this real session's access claims as expired.
                const { ClientSessionService } = requireCore('system/client-auth/client-session.service');
                const signer = app.get(ClientSessionService).jwt;
                const { exp, iat, nbf, ...claims } = signer.verify(message.token, { audience: "client" });
                data = { token: signer.sign(claims, { expiresIn: -10 }) };
            } else if (message.action === "expired-token") {
                data = { token: app.get(JwtService).sign({ id: String(admin.id) }, { expiresIn: -10 }) };
            } else if (message.action === "stop") {
                await close();
                process.send({ id: message.id, ok: true });
                process.exit(0);
                return;
            }
            process.send({ id: message.id, ok: true, data });
        } catch (error) {
            process.send({ id: message.id, ok: false, error: String(error.message) });
        }
    });
})().catch(async (error) => {
    process.send?.({ type: "failure", error: String(error.message) });
    await close();
    process.exit(1);
});
process.on("SIGTERM", () => {
    void close().finally(() => process.exit(0));
});
