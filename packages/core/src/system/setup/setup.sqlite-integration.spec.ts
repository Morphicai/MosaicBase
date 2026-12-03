import "reflect-metadata";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import { Test, TestingModule } from "@nestjs/testing";
import { ValidationPipe, INestApplication } from "@nestjs/common";
import request from "supertest";
import express from "express";
import { createHmac } from "node:crypto";
import { Connection } from "typeorm";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "../client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { UserEntity } from "../user/user.entity";
import { RoleEntity } from "../role/entities/role.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { SiteEntity } from "../site/site.entity";
import { NotificationSceneEntity, NotificationTemplateRevisionEntity } from "../messaging/notification-configuration.entity";
import { NotificationMessageEntity, NotificationQuotaEntity } from "../messaging/notification-delivery.entity";
import { NotificationDriverRegistry } from "../messaging/notification-driver.registry";
import { NotificationConnectionsService } from "../messaging/notification-connections.service";
import { NotificationScenesService } from "../messaging/notification-scenes.service";
import { NotificationRecordsService } from "../messaging/notification-records.service";
import { NotificationHooksService } from "../messaging/notification-hooks.service";
import { parseMessagingHook } from "../messaging/notification-hooks.controller";
import { NotificationStatusQueryEntity } from "../messaging/notification-status-query.entity";
import { AdminSessionService } from "../user/admin-session.service";
import { UserRoleEntity } from "../user/user-role.entity";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { deriveServiceSecret, MosaicServerSdk } from "../../../../server-sdk/src";

// `AppModule` 的传递依赖里，`shared/config/index.ts` 在模块顶层
// `const env = process.env.NODE_ENV || "production"` 读取一次
// `NODE_ENV`（不是在导出的工厂函数调用时才读）。静态 `import` 会在文件里
// 任何 `beforeAll` 运行之前就被提升执行，那时 `NODE_ENV` 还是 Jest 默认
// 设置的 `"test"`（对应不存在的 `test.yml`），不是本文件想要的 `"e2e"`。
// 因此必须在 `beforeAll` 里设置好环境变量之后，再用 `require()` 动态加载
// `AppModule`，不能用文件顶层的 `import`（`import type` 仅用于类型，不
// 产生运行时 require）。
import type { AppModule as AppModuleType } from "../../app.module";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../shared/testing/credentials";

/**
 * Feature: onboarding-seed-abstraction, 任务 9.1（可选属性测试之外的补充集成测试，
 * 对应 Requirements 4.1）。
 *
 * 与 `category.sqlite-integration.spec.ts`（起一个只包含单个 entity 的最小
 * `TypeOrmModule.forRoot()`）不同，本文件需要验证的是"真实安装向导端到端流程在
 * SQLite 下跑通"——`GET /api/setup/status` → `POST /api/setup/initialize` →
 * 再次 `GET /api/setup/status` → `POST /api/login`，这条链路串联了
 * `InitializationGuard`（全局 APP_GUARD）、`SetupService`、
 * `DatabaseInitializerService`/`SeedRunnerService`、`UserService.login()`/
 * `LoginProtectionService` 多个真实模块，因此必须引入完整的
 * `AppModule`（`Test.createTestingModule({ imports: [AppModule] }).compile()`），
 * 不能像 `category.sqlite-integration.spec.ts` 那样只注册单个 entity。
 *
 * 真实文件路径而非 `:memory:`：`SQLITE_DATABASE_PATH` 指向 `os.tmpdir()` 下一个
 * 带随机后缀的文件（避免并发测试互相踩踏），`afterAll` 删除该文件及其可能生成的
 * `-shm`/`-wal` 附属文件（better-sqlite3 默认 journal 模式不是 WAL，但即使切换到
 * WAL 也不会遗留资源——一并清理是防御性写法，不依赖具体 journal 模式假设）。
 *
 * 环境变量在 afterAll 恢复。正常账号密码登录使用真实保护策略，
 * 安装后的登录阈值与转发头检查使用真实保护策略，无测试直通。
 *
 * `SetupService.getCurrentEnvironment()` 在 `NODE_ENV=e2e` 时把当前环境固定
 * 判定为 `"e2e"`——这与 `initialize-system-rollback.property.spec.ts` 每次迭代
 * 换用不同 `NODE_ENV` 字符串（`property3-${counter}`）的做法不同：本文件只跑
 * 一次完整流程（不是 100 次属性测试迭代），且每次运行使用独立的临时 SQLite
 * 文件（全新数据库，不会有残留的 `environment='e2e'` 记录），因此不需要担心
 * 和其它同时跑的测试文件共享同一个数据库/`environment` 冲突。
 */
const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("Setup 安装向导 SQLite 集成测试（真实文件路径，非 :memory:，Requirement 4.1）", () => {
    let app: INestApplication;
    let module: TestingModule;
    let sqliteDbPath: string;
    let accessToken: string;

    const adminAccount = TEST_ADMIN_ACCOUNT;
    const adminPassword = TEST_ADMIN_PASSWORD;
    const serviceSigningKey = "fixture-master-for-messaging-tests";
    const previousServiceSigningKey = process.env.SERVICE_TOKEN_SECRET;

    beforeAll(async () => {
        sqliteDbPath = path.join(os.tmpdir(), `mosaic-setup-test-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);

        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = sqliteDbPath;
        process.env.NODE_ENV = "e2e";
        process.env.TEST_MODE = "true";
        process.env.SERVICE_TOKEN_SECRET = serviceSigningKey;
        process.env.CACHE_PROVIDER = "memory";
        process.env.STORAGE_PROVIDER = "local";
        process.env.STORAGE_DATA_DIR = storageTestRoot;

        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { AppModule } = require("../../app.module") as { AppModule: typeof AppModuleType };

        module = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        // Match the production entrypoint: migrations run before application
        // initialization. Automatic synchronize is not an installation path.
        await module.get(Connection).runMigrations({ transaction: 'each' });

        app = module.createNestApplication();
        app.setGlobalPrefix("api");
        app.use("/api/messaging/receipts", express.raw({ limit: "32kb", type: "application/json", inflate: false }));
        app.use("/api/messaging/hooks", parseMessagingHook);
        app.useGlobalPipes(
            new ValidationPipe({
                transform: true,
                enableDebugMessages: true,
                disableErrorMessages: false,
            }),
        );

        await app.init();
    }, 60000);

    afterAll(async () => {
        if (app) {
            await app.close();
            require("node:fs").rmSync(storageTestRoot, { recursive: true, force: true });
        }

        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        delete process.env.NODE_ENV;
        delete process.env.TEST_MODE;
        if (previousServiceSigningKey === undefined) delete process.env.SERVICE_TOKEN_SECRET;
        else process.env.SERVICE_TOKEN_SECRET = previousServiceSigningKey;
        delete process.env.CACHE_PROVIDER;
        delete process.env.STORAGE_PROVIDER;

        for (const suffix of ["", "-shm", "-wal", "-journal"]) {
            const filePath = `${sqliteDbPath}${suffix}`;
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        }
    }, 30000);

    it("初始化前 GET /api/setup/status 应返回 isInitialized: false", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);

        expect(response.body.data.isInitialized).toBe(false);
    });

    it("POST /api/setup/initialize 用真实账号密码应初始化成功", async () => {
        // `SetupController.initialize()` 没有 `@HttpCode(200)` 装饰器，
        // NestJS 对 POST 请求的默认响应状态码是 201（业务层的 `ResultData.ok()`
        // 仍然把 `code` 字段设为 200，两者是独立的两层状态——HTTP 状态码由
        // NestJS 路由处理器决定，`code` 字段是 `ResultData` 自己的业务约定）。
        const responses = await Promise.all([0, 1].map(() => request(app.getHttpServer())
            .post("/api/setup/initialize").send({ account: adminAccount, password: adminPassword })));
        expect(responses.map(response => response.status).sort()).toEqual([201,409]);
        const response = responses.find(response => response.status === 201);
        expect(response.body.code).toBe(200);
        const created = await app.get(Connection).getRepository(UserEntity).findOne({ account: adminAccount });
        expect(created.fullName).toBe('System administrator');
        expect((await app.get(Connection).getRepository(RoleEntity).find({ order: { id: "ASC" } })).map(role => role.name)).toEqual([
            "Administrator", "Content editor", "Read-only reviewer", "Operations", "Developer", "Product manager", "Growth marketer",
        ]);
        const categories = await app.get(Connection).getRepository(CategoryEntity).find({ order: { sortWeight: "DESC" } });
        expect(categories.map(row => row.code)).toEqual(["blog", "announcements", "product", "research", "safety", "case-studies"]);
        expect(categories.some(row => row.isBuiltIn)).toBe(false);
        const site = await app.get(Connection).getRepository(SiteEntity).findOne({ key: 'main' });
        expect(site.config.defaultLanguage).toBe('en-US');
        const db = app.get(Connection);
        const scenes = await db.getRepository(NotificationSceneEntity).find({ order: { sceneKey: "ASC" } });
        expect(scenes.map(scene => [scene.sceneKey, scene.enabled])).toEqual([
            ["admin-invitation", false], ["admin-invitation-verification", false], ["supabase-sms-verification", false],
        ]);
        expect((await db.getRepository(NotificationTemplateRevisionEntity).find()).every(template =>
            Boolean(template.variants["en-US"] && template.variants["zh-CN"]))).toBe(true);
        expect(await db.getRepository(NotificationMessageEntity).count()).toBe(0);
    });

    it("初始化后再次 GET /api/setup/status 应返回 isInitialized: true", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);

        expect(response.body.data.isInitialized).toBe(true);
    });

    it("已安装后匿名初始化另一账号必须被拒绝，不能新增管理员", async () => {
        const before = await app.get(Connection).getRepository('op_sys_user').count();
        const response = await request(app.getHttpServer()).post('/api/setup/initialize')
            .send({ account: 'secondadmin', password: 'test-only-password' });
        expect(response.status).toBe(409);
        expect(await app.get(Connection).getRepository('op_sys_user').count()).toBe(before);
    });

    it("初始化事务写入默认 Auth 边界，迁移预留的登录路径保持停用", async () => {
        const connection = app.get(Connection);
        const domains = await connection.getRepository(AuthIdentityDomainEntity).find();
        const connections = await connection.getRepository(AuthConnectionEntity).find();
        const realms = await connection.getRepository(AuthRealmEntity).find();
        const bindings = await connection.getRepository(AuthRealmConnectionEntity).find();

        expect(domains).toHaveLength(1);
        expect(connections.every(connection => !connection.enabled)).toBe(true);
        expect(realms).toHaveLength(1);
        expect(bindings.every(binding => !binding.enabled || connections.some(connection =>
            connection.connectionId === binding.connectionId && !connection.enabled))).toBe(true);
    });

    it("POST /api/login 用刚创建的账号密码应登录成功并返回 token", async () => {
        // 同上：`BaseController.login()` 也没有 `@HttpCode(200)`，POST 的
        // NestJS 默认 HTTP 状态码是 201。
        const response = await request(app.getHttpServer())
            .post("/api/login")
            .send({
                account: adminAccount,
                password: adminPassword,
            })
            .expect(201);

        expect(response.body.code).toBe(200);
        expect(response.body.data).toBeDefined();
        expect(response.body.data.accessToken).toBeDefined();
        accessToken = response.body.data.accessToken;
    });

    it("exposes provider configuration only through authenticated management routes", async () => {
        const server = app.getHttpServer();
        const route = "/api/system/messaging";
        await request(server).get(`${route}/drivers`).expect(401);
        const auth = `Bearer ${accessToken}`;
        const drivers = await request(server).get(`${route}/drivers`).set("Authorization", auth).expect(200);
        expect(drivers.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ key: "resend" })]));
        const response = await request(server).post(`${route}/connections`).set("Authorization", auth)
            .send({ name: "Fixture email", driverKey: "resend", settings: { fromAddress: "ops@example.test" } }).expect(201);
        expect(response.body.data).toMatchObject({ enabled: false, credentialsConfigured: false });
    });

    it("activates only a tested binding, preserves live copy, and fences a disabling connection", async () => {
        const priorKey = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");
        const driver = app.get(NotificationDriverRegistry).get("resend");
        const send = jest.spyOn(driver, "send").mockResolvedValue({ state: "accepted", providerMessageId: "fixture-delivery" });
        const server = app.getHttpServer();
        const base = "/api/system/messaging/";
        const auth = `Bearer ${accessToken}`;
        const post = (path: string, body: object) => request(server).post(base + path).set("Authorization", auth).send(body);
        const patch = (path: string, body: object) => request(server).patch(base + path).set("Authorization", auth).send(body);
        const subject = "邀请";
        const key = "admin-invitation";
        const route = `scenes/${key}`;
        const connections = app.get(NotificationConnectionsService);
        const scenes = app.get(NotificationScenesService);
        let resolveSpy: jest.SpyInstance;
        try {
            let connection = (await post("connections", {
                name: "Fixture auth email", driverKey: "resend", purposes: ["authentication"],
                settings: { fromAddress: "auth@example.test", trackingDisabled: true },
            }).expect(201)).body.data;
            const connectionRoute = `connections/${connection.id}`;
            connection = (await post(`${connectionRoute}/credentials`, {
                revision: connection.revision, credentials: { apiKey: "re_fixture_auth" },
            }).expect(201)).body.data;
            connection = (await post(`${connectionRoute}/check`, { revision: connection.revision }).expect(201)).body.data;
            connection = (await patch(connectionRoute, { revision: connection.revision, enabled: true }).expect(200)).body.data;

            const candidate = { connectionId: connection.id, templateRevisionId: `${key}:1` };
            await post(`${route}/activate`, { revision: 1, candidate, testMessageId: "00000000-0000-4000-8000-000000000000" }).expect(409);
            const test = (await post(`${route}/test`, { revision: 1, candidate, recipient: "qa@example.test",
                locale: "zh-CN", idempotencyKey: "fixture-test" }).expect(201)).body.data;
            expect(test.accepted).toBe(true);
            expect(send.mock.calls[0][1]).toMatchObject({ subject: expect.stringContaining(subject),
                text: expect.stringContaining("https://example.invalid/invitation-preview") });
            const live = (await post(`${route}/activate`, { revision: 1, candidate, testMessageId: test.messageId }).expect(201)).body.data;
            expect(live.enabled).toBe(true);

            const layout = (await post("layouts", { layoutKey: "fixture", header: "Mosaic <safe>", footer: "Support" }).expect(201)).body.data;
            await post(`layouts/${layout.id}/publish`, {}).expect(201);
            const draft = (await post("templates", { templateKey: key, layoutRevisionId: layout.id,
                variants: { "en-US": { subject: "New invitation", body: "Please sign in." } } }).expect(201)).body.data;
            await post("templates", { templateKey: key,
                variants: { "en-US": { subject: "{{invitationUrl}}", body: "This must be rejected." } } }).expect(400);
            const preview = (await post(`${route}/preview`, { templateRevisionId: draft.id, locale: "ja-JP" }).expect(201)).body.data;
            expect(preview).toMatchObject({ locale: "en-US", payload: { subject: "New invitation", html: expect.stringContaining("Mosaic &lt;safe&gt;") } });
            expect(send).toHaveBeenCalledTimes(1);

            const command = {
                origin: "auth" as const, sourceId: key, sceneKey: key, recipient: "guest@example.test",
                locale: "zh-CN", idempotencyKey: "fixture-live-before", deadlineAtMs: Date.now() + 5000,
                variables: { invitationUrl: "https://example.test/accept?ticket=fixture-private-token" },
            };
            await expect(scenes.dispatch(command)).resolves.toMatchObject({ accepted: true });
            expect(send.mock.calls[1][1]).toMatchObject({ subject: expect.stringContaining(subject) });
            expect(send.mock.calls[1][1]).toMatchObject({ text: expect.stringContaining("fixture-private-token") });
            const persisted = await app.get(Connection).manager.find(NotificationMessageEntity);
            expect(JSON.stringify(persisted)).not.toMatch(/fixture-private-token|guest@example.test/);
            await post(`templates/${draft.id}/publish`, { scenes: { [key]: live.revision } }).expect(201);
            await expect(scenes.dispatch({ ...command, idempotencyKey: "fixture-live-after" })).resolves.toMatchObject({ accepted: true });
            expect(send.mock.calls[2][1]).toMatchObject({ subject: "New invitation" });
            await expect(scenes.dispatch({ ...command, origin: "service", sourceId: "fixture" }, 1))
                .rejects.toThrow("MESSAGE_SCENE_FORBIDDEN");

            const resolve = connections.resolveForDelivery.bind(connections);
            resolveSpy = jest.spyOn(connections, "resolveForDelivery").mockImplementationOnce(async (...args) => {
                const selected = await resolve(...args);
                await connections.update(connection.id, { revision: connection.revision, enabled: false }, "fixture");
                return selected;
            });
            await expect(scenes.dispatch({ ...command, idempotencyKey: "fixture-racing-disable" })).rejects.toThrow("MESSAGE_CONFIGURATION_CHANGED");
            await expect(scenes.dispatch({ ...command, idempotencyKey: "fixture-after-disable" })).rejects.toThrow("MESSAGE_CONNECTION_UNAVAILABLE");
            await expect(scenes.dispatch(command)).resolves.toMatchObject({ accepted: true });
            expect(send).toHaveBeenCalledTimes(3);
        } finally {
            resolveSpy?.mockRestore();
            send.mockRestore();
            if (priorKey === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
            else process.env.AUTH_SECRET_ENCRYPTION_KEY = priorKey;
        }
    });

    it("lets an editor save and preview drafts with separate publish, send, credential and record permissions", async () => {
        const manager = app.get(Connection).manager;
        const editor = await manager.insert(UserEntity, { account: "fixture-content-editor", password: "fixture", salt: "fixture" });
        const id = Number(editor.identifiers[0].id);
        await manager.insert(UserRoleEntity, { userId: id, roleId: 2 });
        const session = await app.get(AdminSessionService).create(String(id), 0);
        const auth = `Bearer ${session.accessToken}`;
        const http = request(app.getHttpServer());
        const base = "/api/system/messaging";
        const draft = (await http.post(`${base}/templates`).set("Authorization", auth).send({
            templateKey: "draft-for-editor", variants: { "en-US": { subject: "Draft", body: "Draft body." } },
        }).expect(201)).body.data;
        await http.post(`${base}/scenes/admin-invitation/preview`).set("Authorization", auth).send({ templateRevisionId: draft.id }).expect(201);
        for (const path of [`templates/${draft.id}/publish`, "scenes/admin-invitation/test", "connections/fake/credentials"]) {
            await http.post(`${base}/${path}`).set("Authorization", auth).send({}).expect(403);
        }
        await http.get(`${base}/records`).set("Authorization", auth).expect(403);
    });

    it("correlates signed early and late Resend callbacks to the original attempt and preserves acceptance", async () => {
        const priorKey = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");
        const signingKey = Buffer.alloc(32, 4);
        const signingSecret = "whsec_" + signingKey.toString("base64");
        const driver = app.get(NotificationDriverRegistry).get("resend");
        const send = jest.spyOn(driver, "send");
        const service = app.get(NotificationConnectionsService);
        const scenes = app.get(NotificationScenesService);
        const records = app.get(NotificationRecordsService);
        const server = app.getHttpServer();
        try {
            async function connection(name: string) {
                const row = await service.create({ name, driverKey: "resend", purposes: ["authentication"],
                    settings: { fromAddress: "verify@example.test", trackingDisabled: true } }, "1");
                const configured = await service.rotate(row.id, { revision: row.revision, credentials: { apiKey: "re_fixture_verify" } }, "1");
                const checked = await service.check(row.id, { revision: configured.revision }, "1");
                return service.update(row.id, { revision: checked.revision, enabled: true }, "1");
            }
            const original = await connection("Original receipt connection");
            const replacement = await connection("Replacement receipt connection");
            const receiptReady = await service.configureReceipt(original.id, { revision: original.revision, signingSecret }, "1");
            const origin = "/api/messaging/receipts/";
            const sceneKey = "admin-invitation-verification";
            const ts = String(Math.floor(Date.now() / 1000));
            function signed(type: string, providerId: string, svixId: string, occurredAt: number, alter = false) {
                const body = JSON.stringify({ type, created_at: new Date(occurredAt).toISOString(),
                    data: { email_id: providerId, to: ["private-receiver@example.test"], subject: "private-supplier-copy" } });
                const hash = createHmac("sha256", signingKey).update(`${svixId}.${ts}.${body}`).digest("base64");
                return request(server).post(origin + original.id).set("Content-Type", "application/json")
                    .set("svix-id", svixId).set("svix-timestamp", ts).set("svix-signature", `v1,${hash}`).send(alter ? body + " " : body);
            }
            const candidate = { connectionId: original.id, templateRevisionId: `${sceneKey}:1` };
            const time = Date.now();
            await signed("email.delivered", "wrong-id", "evt_unauthenticated", time, true).expect(401);
            await signed("email.delivered", "unmatched-id", "evt_unmatched", time).expect(200);
            send.mockImplementationOnce(async () => {
                await signed("email.delivered", "receipt-early", "evt_early", time).expect(200);
                return { state: "accepted", providerMessageId: "receipt-early" };
            });
            const originalTest = await scenes.test(sceneKey, {
                revision: 1, candidate, recipient: "test@example.test", idempotencyKey: "fixture-receipt",
            }, "1");
            expect(originalTest).toMatchObject({ state: "delivered", accepted: true });
            const live = await scenes.activate(sceneKey, { revision: 1, candidate, testMessageId: originalTest.messageId }, "1");

            const nextCandidate = { ...candidate, connectionId: replacement.id };
            send.mockResolvedValueOnce({ state: "accepted", providerMessageId: "receipt-other" });
            const nextTest = await scenes.test(sceneKey, { revision: live.revision,
                candidate: nextCandidate, recipient: "test@example.test", idempotencyKey: "fixture-receipt-second",
            }, "1");
            await scenes.activate(sceneKey, { revision: live.revision, candidate: nextCandidate, testMessageId: nextTest.messageId }, "1");
            await service.update(original.id, { revision: receiptReady.revision, enabled: false }, "1");
            await signed("email.bounced", "receipt-early", "evt_older", time - 20).expect(200);
            expect((await records.detail(originalTest.messageId)).state).toBe("delivered");
            await signed("email.failed", "receipt-early", "evt_later", time + 20).expect(200);
            await signed("email.failed", "receipt-early", "evt_later", time + 20).expect(200);
            const result = await records.detail(originalTest.messageId);
            expect(result).toMatchObject({ state: "failed", connectionId: original.id, acceptedAtMs: expect.any(Number) });
            expect(result.events.filter(event => event.code === "resend_failed")).toHaveLength(1);
            expect(JSON.stringify(result)).not.toMatch(/private-receiver|private-supplier-copy|fingerprint|dedupeKey/);
            const list = await records.list({ sceneKey, driver: "resend", state: "failed" });
            expect(list.records.map(row => row.messageId)).toEqual([originalTest.messageId]);
            expect((await records.detail(nextTest.messageId)).state).toBe("accepted");
        } finally {
            send.mockRestore();
            if (priorKey === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
            else process.env.AUTH_SECRET_ENCRYPTION_KEY = priorKey;
        }
    });

    it("switches invitation transport only when both scenes work and completes localized email verification and activation", async () => {
        const saved = { encryption: process.env.AUTH_SECRET_ENCRYPTION_KEY, lookup: process.env.AUTH_IDENTIFIER_LOOKUP_KEY };
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");
        process.env.AUTH_IDENTIFIER_LOOKUP_KEY = Buffer.alloc(32, 31).toString("base64");
        const driver = app.get(NotificationDriverRegistry).get("resend");
        const send = jest.spyOn(driver, "send");
        const scenes = app.get(NotificationScenesService);
        const providers = app.get(NotificationConnectionsService);
        const http = request(app.getHttpServer());
        const auth = `Bearer ${accessToken}`;
        const admin = (route: string, body: object) => http.post(`/api/auth/control/${route}`).set("Authorization", auth).send(body);
        try {
            const mode = { mode: "message-center", revision: 1 };
            await admin("invitation-delivery", mode).expect(503);
            const connection = await providers.create({ name: "Invitation runtime connection", driverKey: "resend",
                settings: { fromAddress: "invite@example.test", trackingDisabled: true }, purposes: ["authentication"] }, "1");
            const secured = await providers.rotate(connection.id, { revision: connection.revision, credentials: { apiKey: "re_invite_check" } }, "1");
            const checked = await providers.check(connection.id, { revision: secured.revision }, "1");
            const enabled = await providers.update(connection.id, { revision: checked.revision, enabled: true }, "1");
            const scene = (await scenes.list()).find(row => row.sceneKey === "admin-invitation");
            const candidate = { connectionId: enabled.id, templateRevisionId: "admin-invitation:1" };
            send.mockResolvedValueOnce({ state: "accepted", providerMessageId: "fixture_invite_test" });
            const proof = await scenes.test(scene.sceneKey, { candidate, revision: scene.revision,
                recipient: "qa@example.test", idempotencyKey: "fixture-invite-activation" }, "1");
            await scenes.activate(scene.sceneKey, { candidate, revision: scene.revision, testMessageId: proof.messageId }, "1");
            await admin("invitation-delivery", mode).expect(201);

            let currentUrl = "";
            let previousUrl = "";
            let code = "";
            send.mockImplementation(async (_, payload) => {
                if (payload.channel !== "email") throw new Error("Wrong test channel");
                const url = /https?:\/\/[^\s]+\/invite\/[A-Za-z0-9_-]{43}/.exec(payload.text)?.[0];
                if (url) { previousUrl = currentUrl; currentUrl = url; }
                else code = /(?:^|\n)(\d{8})(?:$|\n)/.exec(payload.text)?.[1] ?? "";
                return { state: "accepted", providerMessageId: `fixture-mail-${send.mock.calls.length}` };
            });
            const issued = (await admin("admin-invitations", { email: "activated@example.test", newAccount: { account: "fixture-mail-agent" },
                locale: "zh-cn" }).expect(201)).body.data;
            expect(issued.deliveryLocale).toBe("zh-CN");
            expect(send.mock.calls.at(-1)[1]).toMatchObject({ subject: expect.stringContaining("邀请") });
            await admin(`admin-invitations/${issued.invitationId}/resend`, {}).expect(201);
            const previousToken = previousUrl.split("/").at(-1);
            const token = currentUrl.split("/").at(-1);
            expect(token).not.toBe(previousToken);
            await http.get(`/api/auth/invitations/${previousToken}`).expect(404);
            await http.post(`/api/auth/invitations/${token}/begin-verify`).send({}).expect(200);
            expect(send.mock.calls.at(-1)[1]).toMatchObject({ subject: "验证受邀邮箱" });
            expect(code).toMatch(/^\d{8}$/);
            await http.post(`/api/auth/invitations/${token}/confirm-verify`).send({ code }).expect(200);
            const activated = await http.post(`/api/auth/invitations/${token}/activate-local`).send({ password: TEST_ADMIN_PASSWORD }).expect(200);
            expect(activated.body.data.account).toBe("fixture-mail-agent");
            await http.get(`/api/auth/invitations/${token}`).expect(404);

            send.mockResolvedValueOnce({ state: "unknown", code: "fixture_uncertain" });
            await admin("admin-invitations", { email: "unconfirmed@example.test",
                newAccount: { account: "fixture-mail-unknown" } }).expect(503);
            const invitations = (await http.get("/api/auth/control/admin-invitations").set("Authorization", auth).expect(200)).body.data;
            expect(invitations.find(row => row.email === "unconfirmed@example.test"))
                .toMatchObject({ status: "delivery_failed", deliveryUnconfirmed: true });
            const pendingRetry = invitations.find(row => row.email === "unconfirmed@example.test");
            let startSend: () => void;
            const started = new Promise<void>(resolve => { startSend = resolve; });
            let finishSend: () => void;
            const canFinish = new Promise<void>(resolve => { finishSend = resolve; });
            send.mockImplementationOnce(async () => {
                startSend();
                await canFinish;
                return { state: "unknown", code: "late_fixture_result" };
            });
            const resend = admin(`admin-invitations/${pendingRetry.invitationId}/resend`, {}).then(response => response);
            await started;
            try { await admin(`admin-invitations/${pendingRetry.invitationId}/revoke`, {}).expect(201); }
            finally { finishSend(); }
            expect((await resend).status).toBe(503);
            const afterRevoke = (await http.get("/api/auth/control/admin-invitations").set("Authorization", auth).expect(200)).body.data;
            expect(afterRevoke.find(row => row.invitationId === pendingRetry.invitationId).status).toBe("revoked");

            let releaseLate: () => void;
            const late = new Promise<void>(resolve => { releaseLate = resolve; });
            let receiveLink: (token: string) => void;
            const link = new Promise<string>(resolve => { receiveLink = resolve; });
            send.mockImplementationOnce(async (_, payload) => {
                if (payload.channel !== "email") throw new Error("Wrong test channel");
                receiveLink(/\/invite\/([A-Za-z0-9_-]{43})/.exec(payload.text)?.[1] ?? "");
                await late;
                return { state: "unknown", code: "late_acceptance_fixture" };
            });
            const accepting = admin("admin-invitations", {
                email: "accepted-during-send@example.test", newAccount: { account: "fixture-accept-race" }, locale: "en-US",
            }).then(response => response);
            const concurrentToken = await Promise.race([link, accepting.then(() => "")]);
            expect(concurrentToken).toHaveLength(43);
            try {
                expect(send.mock.calls.at(-1)[1]).toMatchObject({ subject: "Your admin console invitation" });
                await http.post(`/api/auth/invitations/${concurrentToken}/begin-verify`).send({}).expect(200);
                await http.post(`/api/auth/invitations/${concurrentToken}/confirm-verify`).send({ code }).expect(200);
                await http.post(`/api/auth/invitations/${concurrentToken}/activate-local`).send({ password: TEST_ADMIN_PASSWORD }).expect(200);
            } finally { releaseLate(); }
            expect((await accepting).status).toBe(503);
            const afterAccept = (await http.get("/api/auth/control/admin-invitations").set("Authorization", auth).expect(200)).body.data;
            expect(afterAccept.find(row => row.email === "accepted-during-send@example.test").status).toBe("accepted");
        } finally {
            send.mockRestore();
            for (const [key, prior] of [["AUTH_SECRET_ENCRYPTION_KEY", saved.encryption], ["AUTH_IDENTIFIER_LOOKUP_KEY", saved.lookup]]) {
                if (prior === undefined) delete process.env[key];
                else process.env[key] = prior;
            }
        }
    });

    it("enforces service grants and ownership through the server SDK", async () => {
        const encryption = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");
        const driver = app.get(NotificationDriverRegistry).get("resend");
        const send = jest.spyOn(driver, "send");
        const db = app.get(Connection);
        const scenes = app.get(NotificationScenesService);
        const providers = app.get(NotificationConnectionsService);
        try {
            const setupConnection = await providers.create({
                name: "Application mail", driverKey: "resend", settings: { fromAddress: "app@example.test" },
            }, "1");
            const secured = await providers.rotate(setupConnection.id, { revision: 1, credentials: { apiKey: "re_fixture_sdk" } }, "1");
            const checked = await providers.check(setupConnection.id, { revision: secured.revision }, "1");
            const connection = await providers.update(setupConnection.id, { revision: checked.revision, enabled: true }, "1");
            const template = (await request(app.getHttpServer()).post("/api/system/messaging/templates").set("Authorization", `Bearer ${accessToken}`)
                .send({ templateKey: "status-notice", variants: { "en-US": { subject: "Report", body: "Status {{status}}" } } }).expect(201)).body.data;
            await request(app.getHttpServer()).post(`/api/system/messaging/templates/${template.id}/publish`)
                .set("Authorization", `Bearer ${accessToken}`).send({}).expect(201);
            const scene = await scenes.create({ sceneKey: "status-notice", name: "Status notice", channel: "email",
                defaultLocale: "en-US", variables: [{ key: "status", sample: "Ready", required: true }] }, "1");
            const candidate = { connectionId: connection.id, templateRevisionId: template.id };
            send.mockResolvedValueOnce({ state: "accepted", providerMessageId: "fixture_sdk_check" });
            const test = await scenes.test(scene.sceneKey, { revision: scene.revision, candidate,
                recipient: "qa@example.test", idempotencyKey: "fixture-sdk-test" }, "1");
            const active = await scenes.activate(scene.sceneKey, { revision: scene.revision, candidate, testMessageId: test.messageId }, "1");
            const reporting = await db.manager.save(db.manager.create(ServiceRegistryEntity, {
                key: "reporting-fixture", name: "Reporting fixture", baseUrl: "http://reporting.fixture", grants: ["messaging:send"],
            }));
            await db.manager.save(db.manager.create(ServiceRegistryEntity, {
                key: "other-fixture", name: "Other fixture", baseUrl: "http://other.fixture", grants: ["messaging:read", "messaging:send"],
            }));
            await app.listen(0, "127.0.0.1");
            const baseUrl = `${await app.getUrl()}/api`;
            const sdk = (serviceKey: string) => new MosaicServerSdk({
                baseUrl, serviceKey, serviceIdentitySecret: deriveServiceSecret(serviceSigningKey, serviceKey), timeoutMs: 12_000,
            });
            const caller = sdk(reporting.key);
            const other = sdk("other-fixture");
            const command = { sceneKey: scene.sceneKey, recipient: "demo@example.test", variables: { status: "Ready" }, idempotencyKey: "report-61" };
            await expect(caller.sendMessage(command)).rejects.toMatchObject({ status: 403 });
            await scenes.updateGrants(scene.sceneKey, { revision: active.revision, serviceIds: [reporting.id] }, "1");
            send.mockResolvedValueOnce({ state: "accepted", providerMessageId: "fixture_sdk_delivery" });
            const sent = await caller.sendMessage(command);
            expect(sent.state).toBe("accepted");
            await expect(caller.getMessage(sent.messageId)).rejects.toMatchObject({ status: 403 });
            await db.manager.update(ServiceRegistryEntity, reporting.id, { grants: ["messaging:send", "messaging:read"] });
            await expect(caller.getMessage(sent.messageId)).resolves.toEqual(sent);
            await expect(other.getMessage(sent.messageId)).rejects.toMatchObject({ status: 404 });
            await expect(caller.sendMessage(command)).resolves.toEqual(sent);
            await expect(caller.sendMessage({ ...command, sceneKey: "admin-invitation" })).rejects.toMatchObject({ status: 403 });
            await db.manager.update(ServiceRegistryEntity, reporting.id, { enabled: false });
            await expect(caller.getMessage(sent.messageId)).rejects.toMatchObject({ status: 403 });
            expect(send).toHaveBeenCalledTimes(2);
        } finally {
            send.mockRestore();
            if (encryption === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
            else process.env.AUTH_SECRET_ENCRYPTION_KEY = encryption;
        }
    }, 15_000);

    it("sends finalized email and SMS through explicitly configured application direct routes", async () => {
        const saved = { encryption: process.env.AUTH_SECRET_ENCRYPTION_KEY, environment: process.env.MOSAIC_MESSAGING_ENVIRONMENT };
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");
        process.env.MOSAIC_MESSAGING_ENVIRONMENT = "default";
        const db = app.get(Connection);
        const providers = app.get(NotificationConnectionsService);
        const drivers = app.get(NotificationDriverRegistry);
        const resend = jest.spyOn(drivers.get("resend"), "send").mockResolvedValue({ state: "accepted", providerMessageId: "fixture-direct-mail" });
        const smsSid = "SM" + "4".repeat(32);
        const twilio = jest.spyOn(drivers.get("twilio-sms"), "send").mockResolvedValue({ state: "accepted", providerMessageId: smsSid });
        // Twilio now verifies credentials against the live Messages endpoint; the fixture has no network.
        jest.spyOn(drivers.get("twilio-sms"), "check").mockResolvedValue(undefined);
        const query = jest.spyOn(drivers.get("twilio-sms"), "queryReceipt").mockResolvedValue({
            state: "delivered", providerMessageId: smsSid, occurredAt: new Date(), eventId: "fixture-direct-sms-delivered",
        });
        const aliyunSend = jest.spyOn(drivers.get("aliyun-sms"), "send").mockResolvedValue({ state: "accepted", providerMessageId: "7001^0" });
        const route = "/api/system/messaging";
        const http = request(app.getHttpServer());
        const auth = `Bearer ${accessToken}`;
        const defaults = (channel: string, connectionId: string | null, revision: number) =>
            http.patch(`${route}/direct/routes/${channel}`).set("Authorization", auth).send({ connectionId, revision });
        async function readyConnection(name: string, driverKey: string, settings: object, credentials: object) {
            const draft = await providers.create({ name, driverKey, settings }, "1");
            const secured = await providers.rotate(draft.id, { revision: draft.revision, credentials }, "1");
            const checked = await providers.check(draft.id, { revision: secured.revision }, "1");
            return providers.update(draft.id, { revision: checked.revision, enabled: true }, "1");
        }
        try {
            await db.manager.clear(NotificationQuotaEntity);
            const email = { to: "direct@example.test", subject: "Final subject", text: "Already rendered {{literal}}.\nSecond line.", idempotencyKey: "direct-100" };
            const sms = { to: "+12025550123", text: "Already rendered {{literal}}.", idempotencyKey: "direct-100" };
            const caller = await db.manager.save(db.manager.create(ServiceRegistryEntity, {
                key: "direct-fixture", name: "Direct fixture", baseUrl: "http://direct.fixture", grants: ["messaging:send", "messaging:read"],
            }));
            if (!app.getHttpServer().listening) await app.listen(0, "127.0.0.1");
            const sdk = new MosaicServerSdk({
                baseUrl: `${await app.getUrl()}/api`, serviceKey: caller.key,
                serviceIdentitySecret: deriveServiceSecret(serviceSigningKey, caller.key),
            });
            await expect(sdk.sendEmail(email)).rejects.toMatchObject({ status: 403 });
            await db.manager.update(ServiceRegistryEntity, caller.id, { grants: ["messaging:send-direct", "messaging:read"] });
            await expect(sdk.sendEmail(email)).rejects.toMatchObject({ status: 503 });
            const vault = "/api/system/secrets/groups";
            await http.post(vault).set("Authorization", auth).send({ name: "messaging-resend" }).expect(201);
            const secretRoute = `${vault}/messaging-resend/secrets`;
            const secret = (await http.post(secretRoute).set("Authorization", auth).send({ keyName: "DIRECT_API_KEY" }).expect(201)).body.data;
            await http.post(`${secretRoute}/DIRECT_API_KEY/values`).set("Authorization", auth)
                .send({ env: "default", value: "re_fixture_direct" }).expect(201);
            let directMail = await providers.create({ name: "Direct mail fixture", driverKey: "resend", settings: { fromAddress: "direct@example.test" } }, "1");
            const connectionRoute = `${route}/connections/${directMail.id}`;
            // Bindable secrets come from the generic binding route: shared secrets with a value in the connection environment.
            const optionsRoute = `/api/system/secrets/bindings/options?ownerType=message-connection&ownerId=${directMail.id}&field=apiKey&env=default`;
            await http.get(optionsRoute).expect(401);
            const choices = await http.get(optionsRoute).set("Authorization", auth).expect(200);
            expect(choices.body.data).toEqual([expect.objectContaining({ ref: "messaging-resend/DIRECT_API_KEY", keyName: "DIRECT_API_KEY", groupName: "messaging-resend" })]);
            directMail = (await http.post(`${connectionRoute}/credentials`).set("Authorization", auth).send({ revision: directMail.revision,
                credentials: { apiKey: { ref: "messaging-resend/DIRECT_API_KEY" } } }).expect(201)).body.data;
            directMail = await providers.check(directMail.id, { revision: directMail.revision }, "1");
            directMail = await providers.update(directMail.id, { revision: directMail.revision, enabled: true }, "1");
            const approved = await readyConnection("Approved fixture", "aliyun-sms", {}, {
                accessKeyId: "FixtureKey123", accessKeySecret: "fixture-secret-for-testing",
            });
            await defaults("sms", approved.id, 0).expect(200);
            const aliSms = { to: "+8613800138000", templateId: "SMS_1002", signature: "测试签名", variables: { code: "104927" }, idempotencyKey: "direct-ali-1" };
            const acceptedAli = await sdk.sendSms(aliSms);
            expect(acceptedAli).toMatchObject({ state: "accepted", accepted: true });
            expect(aliyunSend.mock.calls[0][1]).toMatchObject({ channel: "sms", to: aliSms.to, templateId: aliSms.templateId, signature: aliSms.signature, variables: aliSms.variables });
            const directSms = await readyConnection("Direct SMS fixture", "twilio-sms",
                { accountSid: "AC" + "1".repeat(32), sender: "MG" + "2".repeat(32) },
                { apiKeySid: "SK" + "3".repeat(32), apiKeySecret: "fixture-secret-for-testing" });
            await defaults("email", directMail.id, 0).expect(200);
            await defaults("email", directMail.id, 0).expect(409);
            await defaults("sms", directSms.id, 1).expect(200);
            const accepted = await sdk.sendEmail(email);
            expect(accepted.state).toBe("accepted");
            expect(resend.mock.calls[0][0].credentials).toEqual({ apiKey: "re_fixture_direct" });
            expect(resend.mock.calls[0][1]).toEqual({ channel: "email", to: email.to, subject: email.subject, text: email.text });
            await expect(sdk.sendEmail(email)).resolves.toEqual(accepted);
            await expect(sdk.sendEmail({ ...email, text: "Different message." })).rejects.toMatchObject({ status: 409 });
            expect(resend).toHaveBeenCalledTimes(1);
            const acceptedSms = await sdk.sendSms(sms);
            expect(acceptedSms).toMatchObject({ state: "accepted", accepted: true });
            expect(twilio.mock.calls[0][1]).toEqual({ channel: "sms", to: sms.to, text: sms.text });
            const updated = await http.post(`${route}/records/${acceptedSms.messageId}/refresh`).set("Authorization", auth).expect(201);
            expect(updated.body.data).toMatchObject({ state: "delivered", mode: "direct", channel: "sms", sceneKey: null, templateRevision: null });
            await expect(sdk.getMessage(acceptedSms.messageId)).resolves.toMatchObject({ state: "delivered", accepted: true });
            const records = await http.get(`${route}/records?channel=email&driver=resend`).set("Authorization", auth).expect(200);
            expect(records.body.data.records).toContainEqual(expect.objectContaining({
                messageId: accepted.messageId, mode: "direct", channel: "email", sceneKey: null, templateRevision: null,
            }));
            expect(JSON.stringify(records.body.data)).not.toContain(email.text);
            const adminTrial = { ...email, idempotencyKey: "admin-fixture" };
            const postTrial = () => http.post(`${route}/direct/test/email`).set("Authorization", auth).send(adminTrial).expect(201);
            expect((await postTrial()).body.data).toEqual((await postTrial()).body.data);
            await defaults("email", null, 1).expect(200);
            await expect(sdk.sendEmail(email)).resolves.toEqual(accepted);
            await expect(sdk.sendEmail({ ...email, idempotencyKey: "new-direct-after-clear" })).rejects.toMatchObject({ status: 503 });
            expect(resend).toHaveBeenCalledTimes(2);
            expect(twilio).toHaveBeenCalledTimes(1);
        } finally {
            resend.mockRestore();
            twilio.mockRestore();
            query.mockRestore();
            aliyunSend.mockRestore();
            for (const [key, prior] of [["AUTH_SECRET_ENCRYPTION_KEY", saved.encryption], ["MOSAIC_MESSAGING_ENVIRONMENT", saved.environment]]) {
                if (prior === undefined) delete process.env[key];
                else process.env[key] = prior;
            }
        }
    }, 15_000);

    it("accepts an isolated Supabase hook only once and retains acceptance after an Aliyun delivery failure", async () => {
        const priorKey = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");
        const http = request(app.getHttpServer());
        const db = app.get(Connection);
        const providers = app.get(NotificationConnectionsService);
        const scenes = app.get(NotificationScenesService);
        const hooks = app.get(NotificationHooksService);
        const records = app.get(NotificationRecordsService);
        const aliyun = app.get(NotificationDriverRegistry).get("aliyun-sms");
        const send = jest.spyOn(aliyun, "send").mockResolvedValue({ state: "accepted", providerMessageId: "7001^0" });
        const lookup = jest.spyOn(aliyun, "queryReceipt");
        const newerKey = Buffer.alloc(32, 48);
        const olderKey = Buffer.alloc(32, 49);
        const payload = { metadata: { name: "send-sms" }, user: { id: "fixture-user", phone: "12025550101" }, sms: {
            phone: "8613800138000", otp: "620457",
        } };
        const headers = (data: string, key: Buffer, event: string, ageSeconds = 0) => {
            const ts = String(Math.floor(Date.now() / 1000) - ageSeconds);
            return {
                "webhook-id": event, "webhook-timestamp": ts,
                "webhook-signature": "v1," + createHmac("sha256", key).update(`${event}.${ts}.${data}`).digest("base64"),
            };
        };
        const call = (id: string, data: object, key: Buffer, event: string, options: { altered?: boolean; age?: number } = {}) => {
            const raw = JSON.stringify(data);
            return http.post(`/api/messaging/hooks/${id}`).set("Content-Type", "application/json")
                .set(headers(raw, key, event, options.age)).send(options.altered ? raw + " " : raw);
        };
        try {
            // Earlier suites use the same fixture database and global trial quota.
            await db.manager.clear(NotificationQuotaEntity);
            let connection = await providers.create({ name: "Fixture Aliyun", driverKey: "aliyun-sms", purposes: ["authentication"], settings: {} }, "1");
            connection = await providers.rotate(connection.id, { revision: connection.revision, credentials: {
                accessKeyId: "FixtureAccessKey", accessKeySecret: "fixture-sms-only-key",
            } }, "1");
            connection = await providers.check(connection.id, { revision: connection.revision }, "1");
            connection = await providers.update(connection.id, { revision: connection.revision, enabled: true }, "1");
            const sceneKey = "supabase-sms-verification";
            const first = await hooks.create({ name: "Explicit destination", projectLabel: "Test project A", sceneKey }, "1");
            const second = await hooks.create({ name: "Legacy login", projectLabel: "Test project B", sceneKey, legacyLogin: true }, "1");
            const secret = (key: Buffer) => "v1,whsec_" + key.toString("base64");
            const firstKey = await hooks.rotate(first.id, { revision: first.revision, signingSecret: secret(newerKey) }, "1");
            await expect(hooks.rotate(second.id, { revision: second.revision, signingSecret: secret(newerKey).replace(/=+$/, "") }, "1"))
                .rejects.toThrow("MESSAGE_HOOK_SECRET_ALREADY_USED");
            const secondKey = await hooks.rotate(second.id, { revision: second.revision, signingSecret: secret(olderKey) }, "1");
            expect(JSON.stringify(await hooks.list())).not.toMatch(/secretRef|whsec_/);
            await expect(hooks.update(first.id, { revision: firstKey.revision, enabled: true }, "1")).rejects.toThrow("MESSAGE_SCENE_DISABLED");
            const mapping = { templateId: "SMS_123456", signature: "Fixture Auth", variables: { code: "verificationCode" } };
            const candidate = { connectionId: connection.id, templateRevisionId: `${sceneKey}:1`,
                approvedTemplates: { "zh-CN": mapping, "en-US": mapping } };
            const tested = await scenes.test(sceneKey, { revision: 1, candidate, recipient: "+12025550104", idempotencyKey: "aliyun-trial" }, "1");
            expect(tested.accepted).toBe(true);
            await scenes.activate(sceneKey, { revision: 1, candidate, testMessageId: tested.messageId }, "1");
            const activeA = await hooks.update(first.id, { revision: firstKey.revision, enabled: true }, "1");
            const activeB = await hooks.update(second.id, { revision: secondKey.revision, enabled: true }, "1");
            expect(activeB.signingSecretConfigured).toBe(true);
            const visible = await http.get("/api/system/messaging/hooks").set("Authorization", `Bearer ${accessToken}`).expect(200);
            expect(visible.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: first.id, type: "supabase-send-sms" })]));

            await call(first.id, payload, olderKey, "evt_wrong_project").expect(403);
            await call(first.id, payload, newerKey, "evt_tampered", { altered: true }).expect(403);
            await call(first.id, payload, newerKey, "evt_stale", { age: 601 }).expect(403);
            await call(first.id, { ...payload, sms: { ...payload.sms, phone: "" } }, newerKey, "evt_bad_target").expect(400);
            await call(first.id, { user: payload.user, sms: { otp: payload.sms.otp } }, newerKey, "evt_missing_target").expect(400);
            expect(send).toHaveBeenCalledTimes(1);

            send.mockResolvedValueOnce({ state: "accepted", providerMessageId: "7002^0" });
            const accepted = await call(first.id, payload, newerKey, "evt_valid").expect(200);
            expect(accepted.body).toEqual({});
            expect((await hooks.list()).find(item => item.id === first.id)).toMatchObject({
                lastVerifiedAt: expect.any(String), lastResult: "accepted",
            });
            expect(send.mock.calls[1][1]).toEqual({ channel: "sms", to: "+8613800138000", signature: "Fixture Auth",
                templateId: "SMS_123456", variables: { code: payload.sms.otp } });
            await call(first.id, { ...payload, user: { ...payload.user, id: "different-input" } }, newerKey, "evt_valid").expect(400);

            const message = await db.manager.findOneOrFail(NotificationMessageEntity, { origin: "hook", sourceId: first.id });
            const beforeStatus = await records.detail(message.id);
            expect(beforeStatus).toMatchObject({ state: "accepted", maskedRecipient: "••••8000", providerMessageId: "7002^0" });
            lookup.mockResolvedValueOnce({ providerMessageId: "7002^0", eventId: "aliyun-delivery-event", state: "failed", code: "aliyun_delivery_failed", occurredAt: new Date() });
            const updated = await http.post(`/api/system/messaging/records/${message.id}/refresh`)
                .set("Authorization", `Bearer ${accessToken}`).send({}).expect(201);
            expect(updated.body.data).toMatchObject({ state: "failed", acceptedAtMs: expect.any(Number) });
            expect(lookup.mock.calls[0][1]).toMatchObject({ destination: "+8613800138000", providerMessageId: "7002^0", messageId: message.id });
            const encryptionRows = await db.manager.find(NotificationStatusQueryEntity, { select: ["encryptedPayload", "iv", "authTag"] });
            expect(JSON.stringify([updated.body.data, encryptionRows])).not.toMatch(/620457|8613800138000|12025550101/);
            await call(first.id, payload, newerKey, "evt_valid").expect(200);
            expect(send).toHaveBeenCalledTimes(2);

            send.mockResolvedValueOnce({ state: "accepted", providerMessageId: "7003^0" });
            const legacy = { user: payload.user, sms: { otp: payload.sms.otp } };
            await call(second.id, legacy, olderKey, "evt_valid").expect(200);
            expect(send.mock.calls.at(-1)[1]).toMatchObject({ to: "+12025550101" });
            await call(second.id, { ...legacy, sms: { ...legacy.sms, phone: null } }, olderKey, "evt_bad_target").expect(400);

            let start: () => void;
            let finish: () => void;
            const entered = new Promise<void>(resolve => { start = resolve; });
            const release = new Promise<void>(resolve => { finish = resolve; });
            send.mockImplementationOnce(async () => {
                start();
                await release;
                return { state: "accepted", providerMessageId: "7004^0" };
            });
            const original = call(first.id, payload, newerKey, "evt_inflight").then(response => response);
            await Promise.race([entered, original.then(() => { throw new Error("Original dispatch failed"); })]);
            try { await call(first.id, payload, newerKey, "evt_inflight").expect(400); }
            finally { finish(); }
            expect((await original).status).toBe(200);
            await call(first.id, payload, newerKey, "evt_inflight").expect(200);

            send.mockImplementationOnce(() => new Promise(() => undefined));
            const raw = JSON.stringify(payload);
            await expect(hooks.receive(first.id, Buffer.from(raw), headers(raw, newerKey, "evt_timeout"), Date.now() + 300)).resolves.toBe(false);
            await call(first.id, payload, newerKey, "evt_timeout").expect(400);
            const expired = await records.list({ sceneKey, state: "unknown" });
            expect(expired.records).toHaveLength(1);
            await hooks.update(first.id, { revision: activeA.revision, enabled: false }, "1");
            await call(first.id, payload, newerKey, "evt_valid").expect(403);
            await call(second.id, legacy, olderKey, "evt_valid").expect(200);
            expect(send).toHaveBeenCalledTimes(5);
        } finally {
            lookup.mockRestore();
            send.mockRestore();
            if (priorKey === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
            else process.env.AUTH_SECRET_ENCRYPTION_KEY = priorKey;
        }
    }, 15_000);

    it("管理员登录按真实策略触发挑战，伪造转发头不能绕过账号限流", async () => {
        for (let i = 0; i < 10; i++) {
            const response = await request(app.getHttpServer()).post("/api/login")
                .set("X-Forwarded-For", `203.0.113.${i + 1}`)
                .send({ account: "not-installed-limit", password: "incorrect-password" });
            expect(response.body.code).toBe(i < 3 ? 200002 : 200005);
            expect(response.body.data.protection.challengeRequired).toBe(i >= 2);
        }
        const blocked = await request(app.getHttpServer()).post("/api/login")
            .set("X-Forwarded-For", "198.51.100.1")
            .send({ account: "not-installed-limit", password: "incorrect-password" });
        expect(blocked.body.code).toBe(200006);
        expect(blocked.body.data.protection.retryAfterSeconds).toBeGreaterThan(0);
        expect(blocked.body.data.protection.retryAfterSeconds).toBeLessThanOrEqual(60);
        const challenge = await request(app.getHttpServer()).post("/api/login/challenge").send({ account: "not-installed-limit" });
        expect(challenge.body.code).toBe(200);
        expect(challenge.body.data.parameters.algorithm).toBe("PBKDF2/SHA-256");
        await request(app.getHttpServer()).get("/api/captcha/img").expect(404);
    });
});
