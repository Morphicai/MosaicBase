import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { CodeSourceService } from "../code-source.service";
import { ForgeProvider } from "../forge-provider";
import { fakeForgeApi } from "../testing/fake-forge-transport";
import { CodeSourceEntity } from "../../entities/code-source.entity";
import { authorizedKeyBlob } from "../ssh-public-key";

/**
 * forge 仓库准备链路(任务 7.1「勾选后建仓可部署」)的服务层语义:
 * 凭据只进密钥管理(token 两种分存布局都认);webhook secret 生成/复用
 * 只回引用不回值;非 forge/缺 baseUrl/缺凭据给稳定错误;全流程幂等。
 */

function fakeSecrets() {
    const store = new Map<string, string>();
    return {
        store,
        service: {
            resolve: async (ref: string, env: string) => {
                const value = store.get(`${ref}|${env}`);
                if (value === undefined) throw new NotFoundException("SECRET_NOT_FOUND");
                return value;
            },
            writeInternal: async (ref: string, env: string, value: string) => {
                store.set(`${ref}|${env}`, value);
                return { version: 1 };
            },
        } as never,
    };
}

const logService = { createLog: async () => null } as never;
const actor = { id: "1" };

describe("CodeSourceService.forge 仓库准备", () => {
    let connection: Connection;
    let secrets: ReturnType<typeof fakeSecrets>;
    let forge: ReturnType<typeof fakeForgeApi>;
    let service: CodeSourceService;

    beforeEach(async () => {
        connection = await createConnection({
            name: `forge-prepare-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [CodeSourceEntity],
            synchronize: true,
        });
        secrets = fakeSecrets();
        forge = fakeForgeApi({ orgs: new Set(["team"]) });
        service = new CodeSourceService(connection.getRepository(CodeSourceEntity) as never, secrets.service, logService, new ForgeProvider(forge.transport));
    });

    afterEach(async () => { await connection?.close(); });

    async function createForgeSource(credential?: Record<string, string>, config: Record<string, unknown> = { baseUrl: "http://forge.test" }, name = "forge-main") {
        return service.create(actor, { name, kind: "forge", config, credential });
    }

    it("issueDeployKey 输出 authorized_keys 行(不是 PEM),私钥只落引用", async () => {
        const issued = await service.issueDeployKey(actor, "demo-app");
        expect(issued.publicKey.startsWith("ssh-ed25519 ")).toBe(true);
        expect(issued.publicKey).not.toContain("BEGIN PUBLIC KEY");
        expect(issued.publicKey.endsWith(" demo-app")).toBe(true);
        expect(issued.privateKeyRef).toBe("deploy-keys/KEY_DEMO_APP");
        const privateKey = secrets.store.get(`${issued.privateKeyRef}|default`);
        expect(privateKey).toContain("BEGIN PRIVATE KEY");
    });

    it("非 forge kind 拒绝;缺 baseUrl 拒绝;缺凭据拒绝", async () => {
        const generic = await service.create(actor, { name: "generic", kind: "git-deploykey" });
        await expect(service.prepareForgeRepo(actor, generic.codeSourceId, { repoRef: "demo-app" }))
            .rejects.toThrow("CODE_SOURCE_NOT_FORGE");

        const noBaseUrl = await createForgeSource(undefined, {}, "forge-no-url");
        await expect(service.prepareForgeRepo(actor, noBaseUrl.codeSourceId, { repoRef: "demo-app" }))
            .rejects.toThrow("FORGE_BASE_URL_MISSING");

        const noCredential = await createForgeSource(undefined, undefined, "forge-no-cred");
        await expect(service.prepareForgeRepo(actor, noCredential.codeSourceId, { repoRef: "demo-app" }))
            .rejects.toThrow("FORGE_TOKEN_MISSING");
    });

    it("单键布局(base 引用)取 token;建仓+Deploy Key+webhook 全链路,秘密不进结果", async () => {
        await createForgeSource({ token: "tok-forge-1" });
        const source = (await service.list())[0];
        const result = await service.prepareForgeRepo(actor, source.codeSourceId, {
            repoRef: "demo-app",
            deployKeyPublic: null,
            webhookUrl: "https://platform.test/api/hooks/push",
        });

        expect(result.repo).toMatchObject({ owner: "forgeadmin", name: "demo-app", created: true });
        expect(result.webhook.registered).toBe(true);
        expect(result.webhook.created).toBe(true);
        expect(result.webhook.secretRef).toBe("code-sources/CRED_FORGE_MAIN_WEBHOOK_SECRET");
        // 生成的 webhook secret 只落密钥管理:结果与日志里都不出现值。
        const secret = secrets.store.get("code-sources/CRED_FORGE_MAIN_WEBHOOK_SECRET|default");
        expect(secret).toBeTruthy();
        expect(JSON.stringify(result)).not.toContain(secret!);
        // hook 注册时带上了该 secret(fake 记录可见),events=push。
        const hook = forge.state.repos.get("forgeadmin/demo-app")!.hooks[0];
        expect(hook.config.secret).toBe(secret);
        expect(hook.events).toEqual(["push"]);
    });

    it("多键布局(_TOKEN 后缀)取 token;Deploy Key 幂等注册为 read-only", async () => {
        await createForgeSource({ token: "tok-forge-1", "webhook-secret": "preset-secret" });
        const source = (await service.list())[0];
        // 预置的 webhook-secret 在建源时已入库,准备时复用不再生成。
        expect(secrets.store.get("code-sources/CRED_FORGE_MAIN_WEBHOOK_SECRET|default")).toBe("preset-secret");

        const issued = await service.issueDeployKey(actor, "demo-app");
        const result = await service.prepareForgeRepo(actor, source.codeSourceId, {
            repoRef: "team/demo-app",
            deployKeyPublic: issued.publicKey,
            webhookUrl: "https://platform.test/api/hooks/push",
        });

        expect(result.repo).toMatchObject({ owner: "team", created: true });
        expect(result.deployKey).toMatchObject({ registered: true, created: true });
        const key = forge.state.repos.get("team/demo-app")!.keys[0];
        expect(key.read_only).toBe(true);
        expect(key.title).toBe("mosaic-demo-app");
        expect(authorizedKeyBlob(key.key)).toBe(authorizedKeyBlob(issued.publicKey));
        // webhook secret 复用预置值(fake hook 记录可见)。
        expect(forge.state.repos.get("team/demo-app")!.hooks[0].config.secret).toBe("preset-secret");

        const again = await service.prepareForgeRepo(actor, source.codeSourceId, {
            repoRef: "team/demo-app",
            deployKeyPublic: issued.publicKey,
            webhookUrl: "https://platform.test/api/hooks/push",
        });
        expect(again.repo.created).toBe(false);
        expect(again.deployKey.created).toBe(false);
        expect(again.webhook.created).toBe(false);
        expect(forge.state.repos.get("team/demo-app")!.keys).toHaveLength(1);
        expect(forge.state.repos.get("team/demo-app")!.hooks).toHaveLength(1);
    });

    it("webhook 显式 secret(write-only):覆盖入库,结果只回引用", async () => {
        await createForgeSource({ token: "tok-forge-1" });
        const source = (await service.list())[0];
        const result = await service.prepareForgeRepo(actor, source.codeSourceId, {
            repoRef: "demo-app",
            webhookUrl: "https://platform.test/api/hooks/push",
            webhookSecret: "explicit-secret",
        });
        expect(secrets.store.get("code-sources/CRED_FORGE_MAIN_WEBHOOK_SECRET|default")).toBe("explicit-secret");
        expect(result.webhook.secretRef).toBe("code-sources/CRED_FORGE_MAIN_WEBHOOK_SECRET");
        expect(JSON.stringify(result)).not.toContain("explicit-secret");
    });
});
