import { BadRequestException, ConflictException } from "@nestjs/common";
import { AdminIdentityLinkService } from "../admin-identity-link.service";
import { AdminAuthIdentityStatus } from "../entities/admin-auth-identity.entity";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { RegisterAdminIdentityDto } from "../dto/auth-control.dto";

describe("AdminIdentityLinkService (预绑定控制面)", () => {
    function setup() {
        const links: any[] = [];
        const users: any[] = [];
        const connections: any[] = [];
        let sequence = 100;
        const adminIdentities: any = {
            findOne: jest.fn(async ({ where }: any) => links.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null),
            find: jest.fn(async ({ where }: any) => links.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value))),
            create: jest.fn((raw: any) => ({ adminIdentityId: String(++sequence), verifiedAt: null, lastAuthenticatedAt: null, createdAt: new Date(), ...raw })),
            save: jest.fn(async (row: any) => { if (!links.includes(row)) links.push(row); return row; }),
        };
        const usersRepo: any = {
            findOne: jest.fn(async ({ where }: any) => users.find((row) => String(row.id) === String(where.id)) || null),
        };
        // D9/D11 发布关系夹具:c9 发布到管理端应用入口,c2 发布到 C 端入口,c3 发布到第三应用(admin-prebind 泳道)
        const realms: any[] = [
            { realmId: "r1", realmKey: "app", enabled: true, applicationKey: "client-app" },
            { realmId: "r2", realmKey: "console", enabled: true, applicationKey: "admin-app" },
            { realmId: "r3", realmKey: "partner-console", enabled: true, applicationKey: "partner-console" },
        ];
        const bindings: any[] = [
            { realmId: "r2", connectionId: "c9", enabled: true },
            { realmId: "r1", connectionId: "c2", enabled: true },
            { realmId: "r3", connectionId: "c3", enabled: true },
        ];
        // 应用行(D4 注册表):泳道由 completionPolicyRef 决定,预绑定门禁按泳道判定(review H2)
        const applications: any[] = [
            { applicationKey: "client-app", enabled: true, completionPolicyRef: "client-jit" },
            { applicationKey: "admin-app", enabled: true, completionPolicyRef: "admin-prebind" },
            { applicationKey: "partner-console", enabled: true, completionPolicyRef: "admin-prebind" },
        ];
        const connectionsRepo: any = {
            findOne: jest.fn(async ({ where }: any) => connections.find((row) => String(row.connectionKey) === String(where.connectionKey)) || null),
            find: jest.fn(async ({ where }: any) => {
                const ids = Array.isArray(where.connectionId) ? where.connectionId : where.connectionId?.value ?? [];
                return connections.filter((row) => ids.includes(row.connectionId));
            }),
            manager: {
                getRepository: jest.fn((entity: any) => {
                    if (entity === AuthRealmConnectionEntity) return {
                        find: jest.fn(async ({ where }: any = {}) => where?.connectionId !== undefined
                            ? bindings.filter((row) => String(row.connectionId) === String(where.connectionId)) : bindings),
                    };
                    if (entity === AuthRealmEntity) return {
                        find: jest.fn(async ({ where }: any = {}) => {
                            const wanted = where?.realmId;
                            const ids: unknown[] = wanted && typeof wanted === "object" && "_value" in wanted ? (wanted as any)._value : wanted !== undefined ? [wanted] : [];
                            return ids.length ? realms.filter((row) => ids.map(String).includes(String(row.realmId))) : realms;
                        }),
                    };
                    if (entity === AuthApplicationEntity) return {
                        find: jest.fn(async ({ where }: any = {}) => {
                            const wanted = where?.applicationKey;
                            const keys: string[] = Array.isArray(wanted) ? wanted.map(String)
                                : wanted && typeof wanted === "object" && "_value" in wanted ? (wanted as any)._value.map(String)
                                    : wanted !== undefined ? [String(wanted)] : [];
                            return keys.length ? applications.filter((row) => keys.includes(String(row.applicationKey))) : applications;
                        }),
                    };
                    throw new Error("unexpected repository");
                }),
            },
        };
        const operationLogs: any = { createLog: jest.fn(async () => null) };
        const service = new AdminIdentityLinkService(adminIdentities, usersRepo, connectionsRepo, operationLogs);
        const seed = () => {
            users.push({ id: "u7", status: 1, isDeleted: 1, credentialVersion: 3 });
            users.push({ id: "u8", status: 1, isDeleted: 1, credentialVersion: 1 });
            connections.push({ connectionId: "c9", connectionKey: "feishu-admin", driverKey: "feishu-web", archivedAt: null });
            connections.push({ connectionId: "c2", connectionKey: "portal-feishu", driverKey: "feishu-web", archivedAt: null });
            connections.push({ connectionId: "c3", connectionKey: "partner-feishu", driverKey: "feishu-web", archivedAt: null });
        };
        const dto = (extra: Partial<RegisterAdminIdentityDto> = {}): RegisterAdminIdentityDto => ({
            userId: "u7", connectionKey: "feishu-admin", issuer: "https://open.feishu.cn", subject: "ou_admin_1", ...extra,
        } as RegisterAdminIdentityDto);
        return { service, links, users, connections, applications, adminIdentities, connectionsRepo, operationLogs, seed, dto };
    }

    it("pre-binds an identity for a usable admin on an admin-domain connection and writes audit", async () => {
        const { service, links, users, connections, operationLogs, seed, dto } = setup();
        seed();
        const view = await service.register(dto(), "u1");
        expect(view).toMatchObject({ userId: "u7", connectionKey: "feishu-admin", driverKey: "feishu-web", issuer: "https://open.feishu.cn", subject: "ou_admin_1", status: AdminAuthIdentityStatus.PENDING });
        expect(links).toHaveLength(1);
        expect(users).toHaveLength(2);
        expect(connections).toHaveLength(3);
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_identity_prebound", userId: "u7", afterData: expect.objectContaining({ connectionKey: "feishu-admin", actorId: "u1" }) }));
    });

    it("registers identities on a third application's admin-prebind lane (review H2 / spec scenario 3)", async () => {
        // spec 场景 3「第三应用复用内置 admin-prebind 泳道零代码」:此前预绑定门禁硬编码
        // admin-app 归属,partner-console 的方式一律被拒——现在按 completionPolicyRef 判定。
        const { service, links, seed, dto } = setup();
        seed();
        const view = await service.register(dto({ connectionKey: "partner-feishu", subject: "ou_partner_1" }), "u1");
        expect(view).toMatchObject({ connectionKey: "partner-feishu", status: AdminAuthIdentityStatus.PENDING });
        expect(links).toHaveLength(1);
    });

    it("still rejects methods published only to client-jit lane applications", async () => {
        const { service, seed, dto } = setup();
        seed();
        await expect(service.register(dto({ connectionKey: "portal-feishu" }), "u1")).rejects.toThrow("管理完成泳道");
    });

    it("rejects unusable accounts, unknown or archived or client-domain connections", async () => {
        const { service, users, connections, operationLogs, seed, dto } = setup();
        seed();
        await expect(service.register(dto({ userId: "u404" }), "u1")).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.register(dto({ userId: "u404" }), "u1")).rejects.toThrow("不存在或不可用");
        users[0].status = 0;
        await expect(service.register(dto(), "u1")).rejects.toThrow("不存在或不可用");
        users[0].status = 1;
        await expect(service.register(dto({ connectionKey: "portal-feishu" }), "u1")).rejects.toThrow("已发布到管理端应用");
        connections[0].archivedAt = new Date();
        await expect(service.register(dto(), "u1")).rejects.toThrow("已归档");
        connections[0].archivedAt = null;
        expect(operationLogs.createLog).not.toHaveBeenCalled();
    });

    it("rejects duplicate active links but rebinds a revoked row to the new administrator", async () => {
        const { service, links, operationLogs, seed, dto } = setup();
        seed();
        await service.register(dto(), "u1");
        await expect(service.register(dto({ subject: "ou_admin_1", userId: "u8" }), "u1")).rejects.toBeInstanceOf(ConflictException);
        links[0].status = AdminAuthIdentityStatus.REVOKED;
        const rebound = await service.register(dto({ userId: "u8" }), "u1");
        expect(rebound).toMatchObject({ adminIdentityId: links[0].adminIdentityId, userId: "u8", status: AdminAuthIdentityStatus.PENDING, verifiedAt: null });
        expect(links).toHaveLength(1);
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_identity_rebound", userId: "u8" }));
    });

    it("lists links for a user with connection info and revokes with audit, idempotently", async () => {
        const { service, links, operationLogs, seed, dto } = setup();
        seed();
        const created = await service.register(dto(), "u1");
        expect(await service.listByUser("u7")).toEqual([expect.objectContaining({ connectionKey: "feishu-admin", driverKey: "feishu-web", status: AdminAuthIdentityStatus.PENDING })]);
        expect(await service.listByUser("u8")).toEqual([]);

        const revoked = await service.revoke(created.adminIdentityId, "u1");
        expect(revoked.status).toBe(AdminAuthIdentityStatus.REVOKED);
        expect(links[0].status).toBe(AdminAuthIdentityStatus.REVOKED);
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_identity_revoked", beforeData: expect.objectContaining({ status: AdminAuthIdentityStatus.PENDING }) }));

        const auditCalls = operationLogs.createLog.mock.calls.length;
        await service.revoke(created.adminIdentityId, "u1");
        expect(operationLogs.createLog.mock.calls.length).toBe(auditCalls);

        await expect(service.revoke("404", "u1")).rejects.toThrow("不存在");
    });
});
