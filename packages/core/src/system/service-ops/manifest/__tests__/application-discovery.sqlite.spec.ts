import { DeployIntegrationEntity } from "../../../deploy/entities/deploy-integration.entity";
import { DeployTargetEntity } from "../../../deploy/entities/deploy-target.entity";
import { DeployableAppEntity } from "../../../deploy/entities/deployable-app.entity";
import { DeploymentEntity } from "../../../deploy/entities/deployment.entity";
import { MfNamespace } from "../../../federation/capability-discovery.entity";
import { MfProducer } from "../../../federation/capability-registry.entity";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createServer, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Connection, createConnection } from "typeorm";
import { ApplicationDeclarationEntity } from "../application-declaration.entity";
import { ApplicationDiscoveryService, DEPLOYMENT_IDENTITY_HEADER, digestDeploymentIdentity } from "../application-discovery.service";
import { ServiceRegistryEntity } from "../../service-registry.entity";
import { ServiceRegistryService } from "../../service-registry.service";
import { ServiceEventEntity } from "../../entities/service-event.entity";
import type { PortalDomainService } from "../../portal-domain.service";

describe("application declaration discovery over HTTP", () => {
    let db: Connection, server: Server, origin: string;
    let read: ApplicationDiscoveryService, registry: ServiceRegistryService;
    let proof: string | undefined, responseStatus: number, requests: number, stalled: boolean;
    let manifest: unknown;
    const declaration = { manifestVersion: 2, appKey: "notes", name: "Notes", entries: [{ id: "notes", type: "page", pathPattern: "/notes/*" }] };

    beforeEach(async () => {
        proof = undefined;
        requests = 0;
        responseStatus = 200;
        stalled = false;
        manifest = declaration;
        server = createServer((request, response) => {
            requests++;
            if (stalled) return;
            if (request.url !== "/.well-known/mosaic-manifest" || request.headers.authorization || request.headers.cookie) {
                response.writeHead(403).end();
                return;
            }
            if (proof) response.setHeader(DEPLOYMENT_IDENTITY_HEADER, proof);
            response.writeHead(responseStatus, { "Content-Type": "application/json", Connection: "close" }).end(JSON.stringify(manifest));
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const config = createDatabaseConfig({
            entities: [ServiceRegistryEntity, ApplicationDeclarationEntity, MfNamespace, MfProducer, ServiceEventEntity, DeployIntegrationEntity,
                DeployTargetEntity, DeployableAppEntity, DeploymentEntity],
            synchronize: true,
        });
        db = await createConnection({ ...config, name: randomUUID(), type: "better-sqlite3", database: ":memory:" });
        registry = new ServiceRegistryService(db.getRepository(ServiceRegistryEntity), {} as any);
        const domains = {
            serviceIdentityImpact: async () => [],
            activeSiteIdentityConfigurations: async () => [],
        } as unknown as PortalDomainService;
        read = new ApplicationDiscoveryService(db.getRepository(ApplicationDeclarationEntity), registry, domains);
    });

    afterEach(async () => {
        await db.close();
        await new Promise<void>(resolve => server.close(() => resolve()));
    });

    it("creates no entry for an unreadable declaration or for a conflicting manual registration", async () => {
        manifest = { ...declaration, appKey: undefined };
        await expect(read.register(origin, "admin")).rejects.toThrow("APPLICATION_DECLARATION_INVALID");
        expect(await db.getRepository(ServiceRegistryEntity).count()).toBe(0);
        manifest = declaration;
        const existing = await registry.upsert("notes", { name: "Manual Notes", baseUrl: origin }, "admin", { expectedRevision: 0 });
        await expect(read.register(origin, "admin")).rejects.toThrow("APPLICATION_MANUAL_ENTRY_EXISTS");
        expect(await db.getRepository(ApplicationDeclarationEntity).count()).toBe(0);
        expect(await registry.getRawByKey("notes")).toMatchObject({ id: existing.id, name: "Manual Notes" });
    });

    it("does not create a manual discovery record for an unexpected application", async () => {
        await expect(read.register(origin, "admin", "zone-content")).rejects.toThrow("APPLICATION_KEY_CHANGED");
        expect(await db.getRepository(ServiceRegistryEntity).count()).toBe(0);
        expect(await db.getRepository(ApplicationDeclarationEntity).count()).toBe(0);
    });

    it.each([true, false])("approves the shipped Commerce V2 manifest in place (existing workspace: %s)", async existingWorkspace => {
        manifest = JSON.parse(readFileSync(resolve(__dirname, "../../../../../../order-service/src/mosaic-manifest.json"), "utf8"));
        const reserved = {
            name: "Shop", baseUrl: origin, entryType: "zone" as const, trustLevel: "first-party" as const,
            grants: [], enabled: false, pathPattern: "/shop/*",
            gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
        };
        await expect(read.register(origin, "admin")).rejects.toThrow("APPLICATION_MANUAL_ENTRY_EXISTS");
        const order = await registry.upsertManual("order-service", {
            name: "Commerce", baseUrl: origin, scope: "commerce", entryType: existingWorkspace ? "embed" : "none",
            trustLevel: "first-party", grants: ["auth:introspect"],
            ...(existingWorkspace ? {
                permCodes: ["order-service:order:read", "order-service:product:read",
                    "order-service:provider:read", "order-service:application:write"],
                gatewayTargets: { admin: { serviceKey: "order-service", basePath: "/admin/" },
                    publicApi: { serviceKey: "order-service", basePath: "/public" }, internal: { serviceKey: "order-service" } },
            } : { gatewayTargets: { internal: { serviceKey: "order-service" } } }),
        }, "admin", { expectedRevision: 0 });
        const shop = await registry.upsertManual("shop-page", reserved, "admin", { expectedRevision: 0 });
        const candidate = await read.register(origin, "admin", "order-service");
        const approved = await read.approve(candidate.key, {
            expectedRevision: candidate.serviceRevision, expectedServiceId: candidate.serviceId,
            expectedSourceRevision: candidate.sourceRevision, expectedDeploymentAttempt: null,
            expectedFingerprint: candidate.candidate!.integrationFingerprint, grants: ["auth:introspect"],
        }, "admin");
        expect(approved).toMatchObject({ serviceId: order.id,
            serviceRevision: order.configurationRevision + (existingWorkspace ? 0 : 1), state: "active", activePageEntries: [] });
        expect(await registry.getRawByKey("order-service")).toMatchObject({
            id: order.id, manifestVersion: 2, scope: "commerce", entryType: "embed",
            permCodes: ["order-service:order:read", "order-service:product:read",
                "order-service:provider:read", "order-service:application:write"],
            grants: ["auth:introspect"],
            manifest: { permissions: { order: { purpose: "Order queries, creation and payment status" } } },
        });
        expect(await registry.resolveGatewayTarget("commerce", "publicApi")).toMatchObject({ basePath: "/public", serviceKey: "order-service" });
        expect(await registry.resolveGatewayTarget("commerce", "internal")).toMatchObject({ basePath: "", serviceKey: "order-service" });
        expect(await registry.getRawByKey("shop-page")).toMatchObject({ id: shop.id, enabled: false, declarationOwnerId: null });
        const checkout = await registry.upsertManual("commerce-pay-standalone", {
            ...reserved, scope: "commerce-pay-standalone", pathPattern: "/purchase/*",
            gatewayTargets: { page: { serviceKey: "order-service", basePath: "/checkout" } },
        }, "admin", { expectedRevision: 0 });
        expect(checkout.id).not.toBe(shop.id);
        await registry.upsertManual("shop-page", { ...reserved, name: "Legacy Shop" }, "admin", {
            expectedServiceId: shop.id, expectedRevision: shop.configurationRevision,
        });
        const checkoutPage = await registry.getRawByKey(checkout.key);
        expect(checkoutPage).toMatchObject({ enabled: false, grants: [] });
        await registry.upsertManual(checkout.key, {
            ...reserved, scope: checkout.key, pathPattern: "/purchase/*", enabled: true,
            gatewayTargets: { page: { serviceKey: "order-service", basePath: "/checkout" } },
        }, "admin", { expectedServiceId: checkout.id, expectedRevision: checkout.configurationRevision });
        for (const plane of ["page", "publicApi", "internal", "admin"] as const)
            await expect(registry.resolveGatewayTarget(checkout.key, plane)).resolves.toBeNull();
        await expect(registry.upsertManual("commerce-pay-ungranted", {
            ...reserved, grants: undefined, scope: "commerce-pay-ungranted", pathPattern: "/ungranted/*",
            gatewayTargets: { page: { serviceKey: "order-service", basePath: "/checkout" } },
        }, "admin", { expectedRevision: 0 })).rejects.toThrow("APPLICATION_ORIGIN_ALREADY_REGISTERED");
        await expect(read.changeOrigin("order-service", {
            expectedServiceId: approved.serviceId, expectedRevision: approved.serviceRevision,
        }, "http://unused.example.test")).rejects.toThrow("APPLICATION_SOURCE_MANAGED_BY_DEPLOYMENT");
        await expect(registry.upsertManual("unrelated", {
            name: "Other", baseUrl: origin,
        }, "admin", { expectedRevision: 0 })).rejects.toThrow("APPLICATION_ORIGIN_ALREADY_REGISTERED");
    });

    it("previews Commerce permissions and site identity changes without writing approval or revisions", async () => {
        manifest = JSON.parse(readFileSync(resolve(__dirname, "../../../../../../order-service/src/mosaic-manifest.json"), "utf8"));
        const owner = await registry.upsertManual("order-service", {
            name: "Commerce", baseUrl: origin, scope: "commerce", trustLevel: "first-party", entryType: "embed",
            permCodes: ["order-service:order:read", "order-service:product:read"], grants: ["auth:introspect"],
            gatewayTargets: { admin: { serviceKey: "order-service", basePath: "/admin" },
                publicApi: { serviceKey: "order-service", basePath: "/public" }, internal: { serviceKey: "order-service" } },
        }, "admin", { expectedRevision: 0 });
        const candidate = await read.register(origin, "admin", "order-service");
        const domains = { serviceIdentityImpact: jest.fn().mockResolvedValue([
            { origin: "https://shop.example.test", version: 7, state: "active" },
        ]), activeSiteIdentityConfigurations: jest.fn().mockResolvedValue([]) };
        const discovery = new ApplicationDiscoveryService(db.getRepository(ApplicationDeclarationEntity), registry,
            domains as unknown as PortalDomainService);
        const approval = {
            expectedRevision: candidate.serviceRevision, expectedServiceId: owner.id,
            expectedSourceRevision: candidate.sourceRevision, expectedDeploymentAttempt: null,
            expectedFingerprint: candidate.candidate!.integrationFingerprint, grants: ["auth:introspect", "shell-config:read"],
        };
        const before = await discovery.status("order-service");
        const impact = await discovery.previewCommerceApproval("order-service", approval);
        expect(impact).toMatchObject({
            adminPermissions: { added: ["order-service:application:write", "order-service:provider:read"], removed: [] },
            grants: { added: ["shell-config:read"], removed: [] },
            identities: [{ origin: "https://shop.example.test", version: 7, state: "active" }],
            blockers: ["PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL"],
        });
        expect(await discovery.status("order-service")).toEqual(before);
        await expect(discovery.approve("order-service", { ...approval, expectedCommerceImpact: impact.fingerprint }, "admin"))
            .rejects.toThrow("PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL");
        await expect(discovery.approve("order-service", approval, "admin"))
            .rejects.toThrow("PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL");
        domains.serviceIdentityImpact.mockResolvedValue([]);
        await expect(discovery.approve("order-service", { ...approval, expectedCommerceImpact: impact.fingerprint }, "admin"))
            .rejects.toThrow("APPLICATION_COMMERCE_PREVIEW_CHANGED");
        expect(await discovery.status("order-service")).toEqual(before);
        const fresh = await discovery.previewCommerceApproval("order-service", approval);
        await expect(discovery.approve("order-service", { ...approval, expectedCommerceImpact: fresh.fingerprint }, "admin"))
            .resolves.toMatchObject({ state: "active", serviceId: owner.id, serviceRevision: owner.configurationRevision + 1 });
    });

    it("reopens the same source without creating a second registration and refuses an identity change", async () => {
        const [first, retry] = await Promise.all([read.register(origin, "admin"), read.register(origin + "/", "admin")]);
        expect(first.key).toBe("notes");
        expect(retry.serviceId).toBe(first.serviceId);
        expect([first.created, retry.created].sort()).toEqual([false, true]);
        expect(await read.register(origin, "admin")).toMatchObject({ serviceId: first.serviceId, created: false });
        expect(await db.getRepository(ApplicationDeclarationEntity).count()).toBe(1);
        expect(await db.getRepository(ServiceRegistryEntity).count()).toBe(1);
        manifest = { ...declaration, appKey: "other-app" };
        await expect(read.register(origin, "admin")).rejects.toThrow("APPLICATION_KEY_CHANGED");
        expect(await db.getRepository(ServiceRegistryEntity).count()).toBe(1);
        await new Promise(resolve => setTimeout(resolve, 10));
        await read.observe(first.serviceId);
        expect(await read.status("notes")).toMatchObject({ state: "failed", error: "APPLICATION_KEY_CHANGED" });
    });

    it("blocks both orders of registration across manual and declaration entry points", async () => {
        const entries = db.getRepository(ServiceRegistryEntity);
        const manual = await registry.upsertManual("alias", { name: "Notes alias", baseUrl: origin + "/" }, "admin", { expectedRevision: 0 });
        await expect(read.register(origin, "admin")).rejects.toThrow("APPLICATION_MANUAL_ENTRY_EXISTS");
        expect(await entries.count()).toBe(1);
        await registry.remove("alias", "admin", { expectedRevision: 1, expectedServiceId: manual.id });
        await read.register(origin, "admin");
        await expect(registry.upsertManual("alias", { name: "Notes alias", baseUrl: origin + "/" }, "admin", { expectedRevision: 0 }))
            .rejects.toThrow("APPLICATION_ORIGIN_ALREADY_REGISTERED");
        await expect(registry.registerDiscoveryAnchor("second-alias", origin, "admin")).rejects.toThrow("APPLICATION_ORIGIN_ALREADY_REGISTERED");
        expect(await entries.count()).toBe(1);
    });

    it("admits only one owner when manual and declaration registration race", async () => {
        const results = await Promise.allSettled([
            read.register(origin, "admin"),
            registry.upsertManual("alias", { name: "Notes alias", baseUrl: origin }, "admin", { expectedRevision: 0 }),
        ]);
        expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect(await db.getRepository(ServiceRegistryEntity).count()).toBe(1);
    });

    it("reserves the normalized origin during reconfiguration and does not overwrite another application", async () => {
        const notes = await read.register(origin, "admin");
        const otherOrigin = "http://other-app.test";
        const other = await registry.upsert("other", { name: "Other application", baseUrl: otherOrigin }, "admin", { expectedRevision: 0 });
        await db.transaction(manager => read.configure(manager, other.id, otherOrigin, { deploymentAttempt: "1", runtimeProof: null }));
        await expect(read.changeOrigin("notes", { expectedServiceId: notes.serviceId, expectedRevision: notes.serviceRevision }, otherOrigin + "/"))
            .rejects.toThrow("APPLICATION_ORIGIN_IN_USE");
        expect(await read.status("notes")).toMatchObject({ origin, serviceRevision: notes.serviceRevision });
        expect((await read.status("other")).origin).toBe(otherOrigin);
        await expect(db.getRepository(ApplicationDeclarationEntity).update({ serviceId: other.id }, { origin }))
            .rejects.toThrow(/UNIQUE constraint failed/);
    });

    it("discovers before approval, preserves the previous candidate on failure or timeout, and skips a stopped instance", async () => {
        const status = await read.register(origin, "admin");
        const service = await registry.getRawByKey("notes");
        expect(status.state).toBe("pending");
        expect(status.candidate?.declaration).toEqual(declaration);
        expect(service).toMatchObject({ entryType: "none", scope: null, grants: [], manifestVersion: 2 });
        expect(await registry.resolveGatewayTarget("notes", "publicApi")).toBeNull();
        expect(requests).toBe(1);
        responseStatus = 503;
        await new Promise(resolve => setTimeout(resolve, 10));
        await read.sweep();
        expect(await read.status("notes")).toMatchObject({ state: "failed", error: "APPLICATION_DISCOVERY_HTTP_503", candidate: status.candidate });
        stalled = true;
        await read.sweep();
        expect(await read.status("notes")).toMatchObject({ state: "failed", candidate: status.candidate });
        await db.getRepository(ServiceRegistryEntity).update({ id: status.serviceId }, { enabled: false });
        await read.sweep();
        expect(requests).toBe(3);
        expect((await read.status("notes")).state).toBe("stopped");
    }, 12_000);

    it("rejects the old container behind the same healthy managed URL before accepting the new runtime", async () => {
        const managedKey = "deploy-notes-prod";
        const registered = await registry.upsert(managedKey, { name: "Managed Notes", baseUrl: origin }, "admin", { expectedRevision: 0 });
        const expected = "a".repeat(64);
        await db.getRepository(DeploymentEntity).insert({ deploymentId: "8", appId: "1", targetId: "1", envName: "prod" });
        await db.transaction(manager => read.configure(manager, registered.id, origin, {
            deploymentAttempt: "8", runtimeProof: digestDeploymentIdentity(expected),
        }));
        proof = "b".repeat(64);
        await read.observe(registered.id);
        expect(await read.status(managedKey)).toMatchObject({ state: "unverified", candidate: null });
        await expect(read.register(origin, "admin")).rejects.toThrow("APPLICATION_ORIGIN_IN_USE");
        proof = expected;
        await new Promise(resolve => setTimeout(resolve, 10));
        await read.observe(registered.id);
        expect(await read.status(managedKey)).toMatchObject({ state: "pending", candidate: { deploymentAttempt: "8" } });
        expect(await read.register(origin, "admin")).toMatchObject({ key: managedKey, serviceId: registered.id, created: false });
        expect(await db.getRepository(ServiceRegistryEntity).count()).toBe(1);
        const historical = await read.status(managedKey);
        await db.getRepository(ApplicationDeclarationEntity).update(registered.id, { runtimeVerifiedAt: new Date(1) });
        await expect(read.approve(managedKey, {
            expectedServiceId: registered.id, expectedRevision: historical.serviceRevision,
            expectedSourceRevision: historical.sourceRevision, expectedDeploymentAttempt: historical.deploymentAttempt,
            expectedFingerprint: historical.candidate!.integrationFingerprint, grants: [],
        }, "admin")).resolves.toMatchObject({ state: "active" });
    });

    it("locks approval to the matching release and the latest fresh proof, preserving the approved route", async () => {
        const key = "managed-notes";
        const admin = { id: "workspace", type: "admin", scope: "notes-admin", embedPath: "/manage",
            permission: "note:read", esmApp: true };
        manifest = { ...declaration, entries: [...declaration.entries, admin], permissions: { note: ["read"] } };
        const service = await registry.upsert(key, { name: "Managed Notes", baseUrl: origin, trustLevel: "third-party" }, "admin", { expectedRevision: 0 });
        const apps = db.getRepository(DeployableAppEntity);
        const app = await apps.save({ name: "managed-notes", codeSourceId: "1", repoRef: "fixture", manifestJson: "{}", manifestDigest: "a".repeat(64) });
        const targets = db.getRepository(DeployTargetEntity);
        const target = await targets.save({ name: "one", baseUrl: "https://supplier.test", driverKey: "fake",
            credentialRef: "fixture", state: "active", lastProbeOk: true });
        const other = await targets.save({ name: "two", baseUrl: "https://other.test", driverKey: "fake",
            credentialRef: "fixture-other", state: "active", lastProbeOk: true });
        const deployments = db.getRepository(DeploymentEntity);
        const sha = "a".repeat(40);
        const identity = "b".repeat(64);
        const digest = digestDeploymentIdentity(identity);
        const release = await deployments.save({ appId: app.appId, targetId: target.targetId, envName: "prod",
            attemptPhase: "healthy", expectedCommitSha: sha, sourceRevision: sha, runtimeIdentityDigest: digest,
            runtimeInvalidatedAt: new Date(Date.now() - 1000) });
        const owner = await db.getRepository(DeployIntegrationEntity).save({ appId: app.appId, envName: "prod",
            directoryServiceId: service.id, deployedAttemptId: release.deploymentId });
        const releaseId = String(release.deploymentId);
        await db.transaction(manager => read.configure(manager, service.id, origin, { deploymentAttempt: releaseId, runtimeProof: digest }));
        proof = identity;
        await read.observe(service.id);
        const approve = (status: Awaited<ReturnType<ApplicationDiscoveryService["status"]>>, esmAppEntries?: string[],
            approveEsmApp = true, trustEsmAppCode: true | null = true) => read.approve(key, {
            expectedRevision: status.serviceRevision, expectedServiceId: service.id, expectedSourceRevision: status.sourceRevision,
            expectedDeploymentAttempt: releaseId, expectedFingerprint: status.candidate!.integrationFingerprint, grants: [], esmAppEntries,
            ...(trustEsmAppCode && { trustEsmAppCode }),
        }, "admin", { approveEsmApp });
        const pending = await read.status(key);
        expect(pending).toMatchObject({ state: "pending", canApproveEsmApp: true });
        await expect(approve(pending, ["workspace"], false)).rejects.toThrow("APPLICATION_ESMAPP_APPROVAL_REQUIRED");
        await expect(approve(pending, ["workspace"], true, null)).rejects.toThrow("APPLICATION_ESMAPP_CODE_TRUST_REQUIRED");
        await expect(approve(pending, ["unknown"])).rejects.toThrow("APPLICATION_ESMAPP_ENTRIES_INVALID");
        const iframe = await approve(pending);
        expect(iframe).toMatchObject({ state: "active", activeEsmAppEntries: [] });
        expect((await registry.listEmbedEntries()).map(row => row.renderMode)).toEqual([undefined]);
        const esmApp = await approve(iframe, ["workspace"]);
        expect(esmApp.activeEsmAppEntries).toEqual(["workspace"]);
        expect(await registry.getRawByKey(key)).toMatchObject({ trustLevel: "third-party", grants: [] });
        expect(await registry.listEmbedEntries()).toMatchObject([{ scope: "notes-admin", renderMode: "esmapp" }]);
        const rollout = await deployments.save({ appId: app.appId, targetId: target.targetId, envName: "prod",
            attemptPhase: "queued", runtimeInvalidatedAt: new Date(Date.now() - 1000) });
        await read.observe(service.id);
        const duringRollout = await read.status(key);
        expect(duringRollout.canApproveEsmApp).toBe(false);
        const [menu] = await registry.listEmbedEntries();
        const entry = await registry.getRawByKey(menu.key);
        await expect(registry.approvedAdminEsmApp(entry!, { serviceKey: key, baseUrl: origin })).resolves.toBeNull();
        await expect(approve(duringRollout, ["workspace"])).rejects.toThrow("APPLICATION_ESMAPP_DEPLOYMENT_UNVERIFIED");
        await deployments.update(rollout.deploymentId, { attemptPhase: "cancelled" });
        const fallback = await approve(await read.status(key), []);
        expect(fallback.activeEsmAppEntries).toEqual([]);
        const events = await db.getRepository(ServiceEventEntity).find({ where: { type: "service.admin-render-mode.approved" } });
        expect(events).toHaveLength(2);
        expect(events.map(event => [event.by, event.payload.entries.length])).toEqual([["admin", 1], ["admin", 0]]);

        manifest = { ...declaration, entries: [{ id: "notes", type: "page", pathPattern: "/new-notes/*" }] };
        const sources = db.getRepository(ApplicationDeclarationEntity);
        const observe = async () => {
            await new Promise(resolve => setTimeout(resolve, 10));
            await read.observe(service.id);
            return read.status(key);
        };
        const next = await observe();
        await deployments.save({ appId: app.appId, targetId: other.targetId, envName: "prod", attemptPhase: "failed" });
        expect((await read.status(key)).state).toBe("pending");

        await sources.update(service.id, { runtimeVerifiedAt: new Date(Date.now() - 121_000) });
        expect((await read.status(key)).state).toBe("unverified");
        await expect(approve(next)).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
        await observe();

        const now = new Date();
        await deployments.save({ appId: app.appId, targetId: target.targetId, envName: "prod", attemptPhase: "failed", runtimeInvalidatedAt: now });
        await expect(approve(next)).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
        await observe();
        await deployments.update(release.deploymentId, { runtimeInvalidatedAt: new Date() });
        expect((await read.status(key)).state).toBe("unverified");
        await expect(approve(next)).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
        await observe();
        await targets.update(target.targetId, { state: "disabled", runtimeInvalidatedAt: new Date() });
        await expect(approve(next)).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
        await targets.update(target.targetId, { state: "active" });
        await expect(approve(next)).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");

        await observe();
        await deployments.update(release.deploymentId, { runtimeIdentityDigest: "c".repeat(64) });
        await expect(approve(next)).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
        await deployments.update(release.deploymentId, { runtimeIdentityDigest: digest });
        const owners = db.getRepository(DeployIntegrationEntity);
        await owners.update(owner.integrationId, { envName: "stage" });
        await expect(approve(next)).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
        await owners.update(owner.integrationId, { envName: "prod" });
        expect(await registry.matchZonePage("/notes/1")).toMatchObject({ basePath: "/notes" });
        expect(await registry.matchZonePage("/new-notes/1")).toBeNull();

        const fresh = await observe();
        await expect(approve(fresh)).resolves.toMatchObject({ state: "active" });
        expect(await registry.matchZonePage("/new-notes/1")).toMatchObject({ basePath: "/new-notes" });
    });

    it("keeps URL-discovered applications in iframe even if the manifest advertises ESMApp", async () => {
        manifest = { ...declaration, permissions: { note: ["read"] }, entries: [
            { id: "workspace", type: "admin", embedPath: "/manage", permission: "note:read", esmApp: true },
        ] };
        const pending = await read.register(origin, "admin");
        const approval = {
            expectedRevision: pending.serviceRevision, expectedServiceId: pending.serviceId,
            expectedSourceRevision: pending.sourceRevision, expectedDeploymentAttempt: null,
            expectedFingerprint: pending.candidate!.integrationFingerprint, grants: [],
        };
        expect(pending.canApproveEsmApp).toBe(false);
        await expect(read.approve("notes", { ...approval, esmAppEntries: ["workspace"], trustEsmAppCode: true }, "admin", { approveEsmApp: true }))
            .rejects.toThrow("APPLICATION_ESMAPP_DEPLOYMENT_UNVERIFIED");
        await expect(read.approve("notes", approval, "admin")).resolves.toMatchObject({ activeEsmAppEntries: [] });
        expect(await registry.listEmbedEntries()).toMatchObject([{ scope: "notes", trustLevel: "third-party" }]);
    });

    it("applies only approved routes and grants, without forwarding absent planes", async () => {
        manifest = { ...declaration, entries: [...declaration.entries,
            { id: "api", type: "publicApi", scope: "notes", basePath: "/public" }],
            requests: [{ code: "auth:introspect", reason: "App login" }] };
        const pending = await read.register(origin, "admin");
        const approve = (status: Awaited<ReturnType<ApplicationDiscoveryService["status"]>>, grants: string[]) => read.approve("notes", {
            expectedRevision: status.serviceRevision,
            expectedServiceId: status.serviceId,
            expectedSourceRevision: status.sourceRevision,
            expectedDeploymentAttempt: status.deploymentAttempt,
            expectedFingerprint: status.candidate!.integrationFingerprint,
            grants,
        }, "admin");
        const activated = await approve(pending, ["auth:introspect"]);
        expect(activated.state).toBe("active");
        expect(await registry.getRawByKey("notes")).toMatchObject({ grants: ["auth:introspect"] });
        expect(await registry.resolveGatewayTarget("notes", "publicApi")).toMatchObject({ serviceKey: "notes", basePath: "/public" });
        expect(await registry.resolveGatewayTarget("notes", "admin")).toBeNull();
        expect(await registry.resolveGatewayTarget("notes", "internal")).toBeNull();
        expect(await registry.matchZonePage("/notes/1")).toMatchObject({ basePath: "/notes", rest: "/1" });
        await expect(approve(pending, [])).rejects.toThrow("SERVICE_CONFIGURATION_CONFLICT");

        manifest = { ...manifest as object, mfReleases: ["/.well-known/mosaic-mf/sdk/1.1.0/mf-release.json"] };
        await new Promise(resolve => setTimeout(resolve, 10));
        await read.observe(pending.serviceId);
        const sdkOnly = await read.status("notes");
        expect(sdkOnly.state).toBe("active");
        expect(sdkOnly.candidate?.discoveryFingerprint).not.toBe(pending.candidate?.discoveryFingerprint);
        expect(sdkOnly.activeFingerprint).toBe(activated.activeFingerprint);

        manifest = { ...declaration, mfReleases: ["/.well-known/mosaic-mf/sdk/2.0.0/mf-release.json"] };
        await new Promise(resolve => setTimeout(resolve, 10));
        await read.observe(pending.serviceId);
        const changed = await read.status("notes");
        expect(changed.state).toBe("pending");
        expect(await registry.getRawByKey("notes")).toMatchObject({ grants: ["auth:introspect"] });
        const reduced = await approve(changed, []);
        expect(await registry.resolveGatewayTarget("notes", "publicApi")).toBeNull();
        expect(await registry.getRawByKey("notes")).toMatchObject({ grants: [] });
        const stopped = await read.setEnabled("notes", { expectedServiceId: reduced.serviceId, expectedRevision: reduced.serviceRevision }, false);
        expect(await registry.matchZonePage("/notes/1")).toBe("disabled");
        expect(await registry.listZoneRoutes()).not.toContainEqual(expect.objectContaining({ pathPattern: "/notes/*" }));
        expect(stopped.activePageEntries[0].enabled).toBe(true);

        // Older releases wrote the parent switch into the page row. Preserve the saved false on resume.
        await db.getRepository(ServiceRegistryEntity).update(stopped.activePageEntries[0].id, { enabled: false });
        const resumed = await read.setEnabled("notes", expected(stopped), true);
        expect(resumed.activePageEntries[0].enabled).toBe(false);
        expect(await registry.matchZonePage("/notes/1")).toBe("disabled");
        await read.setPagesEnabled("notes", expected(resumed), true);
        expect(await registry.matchZonePage("/notes/1")).toMatchObject({ basePath: "/notes", rest: "/1" });
    });

    it("approves an API-only application without any site entry", async () => {
        manifest = { ...declaration, entries: [{ id: "read", type: "publicApi", scope: "notes", basePath: "/data" }] };
        const pending = await read.register(origin, "admin");
        const active = await read.approve(pending.key, {
            expectedRevision: pending.serviceRevision, expectedServiceId: pending.serviceId,
            expectedSourceRevision: pending.sourceRevision, expectedDeploymentAttempt: pending.deploymentAttempt,
            expectedFingerprint: pending.candidate!.integrationFingerprint, grants: [],
        }, "admin");
        expect(active.activePageEntries).toEqual([]);
        expect(await registry.resolveGatewayTarget("notes", "publicApi")).toMatchObject({ serviceKey: "notes", basePath: "/data" });
    });

    it("binds an operator-approved page name and hidden path to a specific installation", async () => {
        manifest = { ...declaration, entries: [
            { id: "page", type: "page", pathPattern: "/notes/*", entryName: "notes" },
            { id: "second", type: "page", pathPattern: "/second/*" },
            { id: "asset", type: "asset", pathPattern: "/_next/*", basePath: "/_next" },
        ] };
        const approve = (status: Awaited<ReturnType<ApplicationDiscoveryService["status"]>>, pageEntries?: Parameters<ApplicationDiscoveryService["approve"]>[1]["pageEntries"]) =>
            read.approve(status.key, {
                expectedRevision: status.serviceRevision, expectedServiceId: status.serviceId, expectedSourceRevision: status.sourceRevision,
                expectedDeploymentAttempt: status.deploymentAttempt, expectedFingerprint: status.candidate!.integrationFingerprint,
                grants: [], pageEntries,
            }, "admin");
        const site = await read.register(origin, "admin");
        const selected = [{ id: "page", name: "notes", portalVisibility: "mapped-only", pathMode: "internal" }] as const;
        await expect(approve(site)).rejects.toThrow("APPLICATION_PAGE_APPROVAL_REQUIRED");
        await expect(approve(site, [...selected, { ...selected[0], id: "second" }]))
            .rejects.toThrow("APPLICATION_PAGE_APPROVAL_INVALID");
        const activated = await approve(site, [...selected]);
        const entry = activated.activePageEntries.find(row => row.entryId === "page")!;
        expect(entry).toMatchObject({ pageEntryName: "notes", portalVisibility: "mapped-only" });
        expect(entry.pathPattern).toBe(`/_apps/notes/${entry.key}/*`);
        const asset = activated.activePageEntries.find(row => row.entryId === "asset")!;
        expect(asset).toMatchObject({ declaredPath: "/_next/*", portalAsset: true, portalVisibility: "mapped-only" });
        expect(asset.pathPattern).toBe(`/_apps/notes/${asset.key}/*`);
        expect(await registry.matchZonePage(entry.pathPattern!.replace("*", "42"))).toBeNull();
        await expect(approve(activated, [{ ...selected[0], name: "another" }])).rejects.toThrow("APPLICATION_PAGE_NAME_IMMUTABLE");
        expect((await approve(activated)).activePageEntries).toContainEqual(entry);

        const active = await read.status(site.key);
        const stopped = await read.setEnabled(site.key, { expectedServiceId: active.serviceId, expectedRevision: active.serviceRevision }, false);
        await read.remove(site.key, { expectedServiceId: stopped.serviceId, expectedRevision: stopped.serviceRevision,
            expectedSourceRevision: stopped.sourceRevision }, "admin");
        const replacement = await approve(await read.register(origin, "admin"), [...selected]);
        expect(replacement.activePageEntries.find(row => row.entryId === "page")?.key).not.toBe(entry.key);
    });

    it("rolls back every entry if one conflicts with an existing manual registration", async () => {
        await registry.upsert("manual", { name: "Manual", baseUrl: "http://manual.test", scope: "taken" }, "admin", { expectedRevision: 0 });
        manifest = { ...declaration, entries: [...declaration.entries, { id: "conflict", type: "publicApi", scope: "taken", basePath: "/" }] };
        const pending = await read.register(origin, "admin");
        await expect(read.approve("notes", {
            expectedRevision: pending.serviceRevision, expectedServiceId: pending.serviceId,
            expectedSourceRevision: pending.sourceRevision, expectedDeploymentAttempt: null,
            expectedFingerprint: pending.candidate!.integrationFingerprint, grants: [],
        }, "admin")).rejects.toThrow("taken");
        expect(await registry.listZoneRoutes()).toEqual([]);
        expect(await registry.resolveGatewayTarget("taken", "publicApi")).toMatchObject({ serviceKey: "manual" });
        expect((await read.status("notes")).state).toBe("pending");
    });

    it("rejects newly unified reserved scopes during declaration approval and rolls back cleanly", async () => {
        manifest = { ...declaration, entries: [...declaration.entries, { id: "bad-scope", type: "publicApi", scope: "site-oidc", basePath: "/" }] };
        const pending = await read.register(origin, "admin");
        await expect(read.approve("notes", {
            expectedRevision: pending.serviceRevision, expectedServiceId: pending.serviceId,
            expectedSourceRevision: pending.sourceRevision, expectedDeploymentAttempt: null,
            expectedFingerprint: pending.candidate!.integrationFingerprint, grants: [],
        }, "admin")).rejects.toThrow(/site-oidc/);
        expect(await registry.listZoneRoutes()).toEqual([]);
        expect(await registry.resolveGatewayTarget("site-oidc", "publicApi")).toBeNull();
        expect((await read.status("notes")).state).toBe("pending");
    });

    it.each([false, true])("removes a disabled declaration and opens its route and origin for reuse (managed: %s)", async managed => {
        manifest = { ...declaration, entries: [...declaration.entries,
            { id: "api", type: "publicApi", scope: "commerce", basePath: "/public" }] };
        const key = managed ? "deploy-notes-sandbox" : "notes";
        if (managed) {
            const owner = await registry.upsert(key, { name: "Managed Notes", baseUrl: origin }, "admin", { expectedRevision: 0 });
            proof = "a".repeat(64);
            await db.getRepository(DeploymentEntity).insert({ deploymentId: "8", appId: "1", targetId: "1", envName: "sandbox" });
            await db.transaction(manager => read.configure(manager, owner.id, origin, {
                deploymentAttempt: "8", runtimeProof: digestDeploymentIdentity(proof!),
            }));
            await read.observe(owner.id);
        } else await read.register(origin, "admin");
        const pending = await read.status(key);
        const baseline = expected(pending);
        const active = await read.approve(key, {
            ...baseline, expectedFingerprint: pending.candidate!.integrationFingerprint,
            expectedDeploymentAttempt: pending.deploymentAttempt, grants: [],
        }, "admin");
        await expect(read.remove(key, expected(active), "admin")).rejects.toThrow("APPLICATION_DISABLE_BEFORE_REMOVAL");
        expect(await registry.resolveGatewayTarget("commerce", "publicApi")).toMatchObject({ serviceKey: key });

        const stopped = await read.setEnabled(key, expected(active), false);
        await expect(read.remove(key, expected(active), "admin")).rejects.toThrow("SERVICE_CONFIGURATION_CONFLICT");
        await expect(read.remove(key, { ...expected(stopped), expectedSourceRevision: stopped.sourceRevision + 1 }, "admin"))
            .rejects.toThrow("APPLICATION_DISCOVERY_SOURCE_CONFLICT");
        const unrelated = await registry.upsertManual("other", { name: "Other", baseUrl: "http://other.test", scope: "other",
            gatewayTargets: { publicApi: { serviceKey: key } } }, "admin", { expectedRevision: 0 });
        await expect(read.remove(key, expected(stopped), "admin")).rejects.toThrow("APPLICATION_DIRECTORY_REFERENCED");
        expect(await registry.hasGatewayScope("commerce")).toBe(true);
        await registry.remove("other", "admin", { expectedServiceId: unrelated.id, expectedRevision: unrelated.configurationRevision });

        await expect(read.remove(key, expected(stopped), "admin")).resolves.toEqual({ key, serviceId: stopped.serviceId, removedEntries: 2 });
        expect(await registry.matchZonePage("/notes/1")).toBeNull();
        expect(await registry.hasGatewayScope("commerce")).toBe(false);
        expect(await db.getRepository(ServiceEventEntity).findOne({ type: "service.removed", by: "admin" }))
            .toMatchObject({ payload: { serviceId: stopped.serviceId, deploymentAttempt: pending.deploymentAttempt, removedEntries: 2 } });
        const replacement = await read.register(origin, "admin");
        expect(replacement.serviceId).not.toBe(stopped.serviceId);
        await read.approve(replacement.key, {
            ...expected(replacement), expectedDeploymentAttempt: null, expectedFingerprint: replacement.candidate!.integrationFingerprint, grants: [],
        }, "admin");
        expect(await registry.resolveGatewayTarget("commerce", "publicApi")).toMatchObject({ serviceKey: replacement.key });
    });
});

function expected(status: Awaited<ReturnType<ApplicationDiscoveryService["status"]>>) {
    return { expectedRevision: status.serviceRevision, expectedServiceId: status.serviceId, expectedSourceRevision: status.sourceRevision };
}
