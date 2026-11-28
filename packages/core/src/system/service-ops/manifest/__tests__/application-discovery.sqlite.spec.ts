import { MfNamespace } from "../../../federation/capability-discovery.entity";
import { randomUUID } from "node:crypto";
import { createServer, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Connection, createConnection } from "typeorm";
import { ApplicationDeclarationEntity } from "../application-declaration.entity";
import { ApplicationDiscoveryService, DEPLOYMENT_IDENTITY_HEADER, digestDeploymentIdentity } from "../application-discovery.service";
import { ServiceRegistryEntity } from "../../service-registry.entity";
import { ServiceRegistryService } from "../../service-registry.service";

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
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:",
            entities: [ServiceRegistryEntity, ApplicationDeclarationEntity, MfNamespace], synchronize: true });
        registry = new ServiceRegistryService(db.getRepository(ServiceRegistryEntity), {} as any);
        read = new ApplicationDiscoveryService(db.getRepository(ApplicationDeclarationEntity), registry);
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
        await read.setEnabled("notes", { expectedServiceId: reduced.serviceId, expectedRevision: reduced.serviceRevision }, false);
        expect(await registry.matchZonePage("/notes/1")).toBe("disabled");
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
});
