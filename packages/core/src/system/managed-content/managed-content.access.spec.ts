import { ConfigService } from "@nestjs/config";
import { FileCatalog } from "../oss/file-catalog.service";
import { ContentPrincipal } from "./managed-content.access";
import { ManagedContentDatabase } from "./managed-content.database";
import { ManagedContentService } from "./managed-content.service";
import { ContentGrantAction, ContentScope, ManagedGrantRow, ManagedModelRow } from "./managed-content.types";
import type { ServiceRegistryService } from "../service-ops/service-registry.service";
import type { SiteService } from "../site/site.service";

const SITE: ContentScope = { kind: "site", key: "site" };
const APP: ContentScope = { kind: "app", key: "events" };
const at = "2026-01-01T00:00:00.000Z";
const inherited = "activity-settings";
const explicit = "explicit-settings";

const principal = (perms: string[] = [], id = "41", roleIds: string[] = []): ContentPrincipal => ({ type: 1, id, roleIds, perms });

function model(scope: ContentScope, modelKey: string, accessMode: ManagedModelRow["accessMode"]): ManagedModelRow {
    return {
        id: 1, ownerKind: scope.kind, ownerKey: scope.key, modelKey, status: "active", isPublic: false,
        accessMode, definitionRevision: 1, candidateRevision: 1, declaredVersion: null, declaredDigest: null,
        candidate: null,
        active: { kind: "singleton", modelKey, label: {}, menu: { group: "events", groupLabel: {}, order: 1 }, listColumns: [], fields: [] },
        createdAt: at, updatedAt: at,
    };
}

function grant(scope: ContentScope, modelKey: string, subjectType: ManagedGrantRow["subjectType"], subjectId: string, actions: ContentGrantAction[]): ManagedGrantRow {
    return { id: 1, ownerKind: scope.kind, ownerKey: scope.key, modelKey, subjectType, subjectId, actions, createdAt: at, updatedAt: at };
}

function fixture(grants: ManagedGrantRow[] = []) {
    const rows = [model(SITE, inherited, "inherit"), model(SITE, explicit, "explicit"), model(APP, inherited, "explicit"), model(APP, explicit, "explicit")];
    const inScope = (row: { ownerKind: string; ownerKey: string }, scope?: ContentScope | null) =>
        !scope || (row.ownerKind === scope.kind && row.ownerKey === scope.key);
    const store = {
        opened: true,
        listModels: async (scope: ContentScope) => rows.filter(row => inScope(row, scope)),
        findModel: async (scope: ContentScope, modelKey: string) => rows.find(row => inScope(row, scope) && row.modelKey === modelKey) ?? null,
        listGrants: async (scope: ContentScope | null) => grants.filter(row => inScope(row, scope)),
        findRecord: jest.fn().mockResolvedValue(null),
    };
    const registry = { getByKey: async (key: string) => key === APP.key ? { key, name: "Events", enabled: true } : null };
    const service = new ManagedContentService({ store } as unknown as ManagedContentDatabase, {} as SiteService,
        registry as unknown as ServiceRegistryService, new ConfigService(), {} as FileCatalog);
    return { service, store };
}

describe("managed content authorization", () => {
    it.each(["platform:content:read", "platform:content-model:define", "platform:content-model:activate", "platform:content-model:grant"])(
        "does not grant record writes to %s in inherited mode", async permission => {
            const { service } = fixture();
            const actor = principal([permission]);
            await expect(service.getModel(actor, SITE, inherited)).resolves.toHaveProperty("modelKey", inherited);
            await expect(service.saveRecord(actor, SITE, inherited, "_singleton", {})).rejects.toHaveProperty("status", 403);
        },
    );

    it("shows inherited records only to record readers or writers and respects wildcard write permissions", async () => {
        const { service } = fixture();
        expect((await service.menus(principal(["platform:content:read"])))[0].items).toMatchObject([{ modelKey: inherited, canWrite: false }]);
        expect((await service.menus(principal(["platform:content:*"])))[0].items).toMatchObject([{ modelKey: inherited, canWrite: true }]);
        await expect(service.menus(principal(["platform:content-model:define"]))).resolves.toEqual([]);
        await expect(service.getRecord(principal(["platform:content:write"]), SITE, inherited, "_singleton")).rejects.toHaveProperty("status", 403);
    });

    it("allows explicit site grants to discover the workspace and their model without inheriting other models", async () => {
        const { service } = fixture([grant(SITE, explicit, "role", "7", ["read", "write"])]);
        const actor = principal([], "41", ["7"]);
        await expect(service.scopes(actor)).resolves.toEqual([{ scope: SITE, name: null, canDefine: false, canActivate: false, canGrant: false }]);
        expect((await service.menus(actor))[0].items).toMatchObject([{ modelKey: explicit, canWrite: true }]);
        expect((await service.listModels(actor, SITE)).map(item => item.modelKey)).toEqual([explicit]);
        await expect(service.getModel(actor, SITE, inherited)).rejects.toHaveProperty("status", 403);
        await expect(service.createModel(actor, SITE, {})).rejects.toHaveProperty("status", 403);
    });

    it("keeps site explicit authorization separate from inherited content permissions", async () => {
        const { service } = fixture([grant(SITE, explicit, "user", "41", ["read"]), grant(SITE, explicit, "user", "42", ["write"])]);
        const actor = principal(["platform:content:read", "platform:content:write"]);
        const items = (await service.menus(actor))[0].items;
        expect(items).toMatchObject([{ modelKey: inherited, canWrite: true }, { modelKey: explicit, canWrite: false }]);
        await expect(service.saveRecord(actor, SITE, explicit, "_singleton", {})).rejects.toHaveProperty("status", 403);
        await expect(service.getRecord(principal(["platform:content:read"], "42"), SITE, explicit, "_singleton")).rejects.toHaveProperty("status", 403);
    });

    it("does not use a user ID to match a role grant, or a role ID to match a user grant", async () => {
        const { service } = fixture([
            grant(APP, inherited, "role", "41", ["write"]),
            grant(APP, explicit, "user", "67", ["write"]),
            grant(SITE, explicit, "role", "41", ["write"]),
        ]);
        const actor = principal([], "41", ["67"]);
        await expect(service.scopes(actor)).resolves.toEqual([]);
        await expect(service.menus(actor)).resolves.toEqual([]);
        await expect(service.listModels(actor, APP)).rejects.toHaveProperty("status", 404);
        await expect(service.saveRecord(actor, APP, inherited, "_singleton", {})).rejects.toHaveProperty("status", 404);
        await expect(service.saveRecord(actor, SITE, explicit, "_singleton", {})).rejects.toHaveProperty("status", 403);
    });

    it("uses the same per-model visibility for an app list and its details", async () => {
        const { service } = fixture([grant(APP, inherited, "user", "41", ["read"])]);
        const actor = principal();
        expect((await service.listModels(actor, APP)).map(item => item.modelKey)).toEqual([inherited]);
        await expect(service.getModel(actor, APP, inherited)).resolves.toHaveProperty("modelKey", inherited);
        await expect(service.getModel(actor, APP, explicit)).rejects.toHaveProperty("status", 404);
        await expect(service.saveRecord(actor, APP, inherited, "_singleton", {})).rejects.toHaveProperty("status", 403);
    });
});
