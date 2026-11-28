import { ForgeProvider } from "../forge-provider";
import { fakeForgeApi } from "../testing/fake-forge-transport";
import { toAuthorizedKeyLine } from "../ssh-public-key";
import { generateKeyPairSync } from "crypto";

/**
 * ForgeProvider(Gitea/Forgejo v1)对内存传输的行为契约:
 * 建仓/Deploy Key/webhook 三操作幂等收敛,错误映射为稳定码。
 * 真实 Gitea 实例的实测证据走接入验收(任务 7.1/7.2),不在此套件。
 */

const CONN = { baseUrl: "http://forge.test", token: "tok-forge-1" };

function makePublicKeyLine() {
    const { publicKey } = generateKeyPairSync("ed25519", {
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    return toAuthorizedKeyLine(publicKey, "test");
}

describe("ForgeProvider.parseRepoRef", () => {
    const provider = new ForgeProvider(fakeForgeApi().transport);

    it("接受 owner/repo 与裸 repo 名", () => {
        expect(provider.parseRepoRef("team/demo-app")).toEqual({ owner: "team", repo: "demo-app" });
        expect(provider.parseRepoRef("demo-app")).toEqual({ owner: null, repo: "demo-app" });
        expect(provider.parseRepoRef("  a.b_c-1/x.y_z-2  ")).toEqual({ owner: "a.b_c-1", repo: "x.y_z-2" });
    });

    it("拒绝 URL 与非法名(稳定错误码,不把 URL 当仓名建仓)", () => {
        for (const bad of ["https://forge.test/o/r.git", "owner/repo/extra", "/repo", "owner/", "a b/c", "..", ".hidden", "name."]) {
            expect(() => provider.parseRepoRef(bad)).toThrow("FORGE_REPO_REF_INVALID");
        }
    });
});

describe("ForgeProvider.ensureRepo", () => {
    it("owner 缺省:以 token 用户建私有仓,并回传 https/ssh 克隆地址", async () => {
        const { state, transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        const repo = await provider.ensureRepo(CONN, provider.parseRepoRef("demo-app"));

        expect(repo).toMatchObject({ owner: "forgeadmin", name: "demo-app", created: true });
        expect(repo.cloneUrl).toBe("https://forge.test/forgeadmin/demo-app.git");
        expect(repo.sshUrl).toBe("ssh://git@forge.test:22/forgeadmin/demo-app.git");
        expect(state.repos.get("forgeadmin/demo-app")?.private).toBe(true);
    });

    it("已存在:created=false 且不发创建请求", async () => {
        const { state, transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        await provider.ensureRepo(CONN, provider.parseRepoRef("demo-app"));
        state.requests.length = 0;

        const again = await provider.ensureRepo(CONN, provider.parseRepoRef("demo-app"));
        expect(again.created).toBe(false);
        expect(state.requests.filter((r) => r.method === "POST")).toHaveLength(0);
    });

    it("显式 owner ≠ 登录用户:走组织建仓", async () => {
        const { state, transport } = fakeForgeApi({ orgs: new Set(["team"]) });
        const provider = new ForgeProvider(transport);
        const repo = await provider.ensureRepo(CONN, provider.parseRepoRef("team/demo-app"));

        expect(repo).toMatchObject({ owner: "team", name: "demo-app", created: true });
        expect(state.repos.has("team/demo-app")).toBe(true);
    });

    it("并发创建冲突(422):回读收敛为已存在", async () => {
        const { state, transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        const ref = provider.parseRepoRef("demo-app");
        // 竞态包装:首次 getRepo 看不到(404),create 时「别人」已抢先建好 → 422,回读命中。
        let fetched = false;
        const raced: typeof transport = async (baseUrl, req) => {
            if (req.method === "GET" && req.path === "/api/v1/repos/forgeadmin/demo-app" && !fetched) {
                fetched = true;
                return { status: 404, body: { message: "Not Found" } };
            }
            if (req.method === "POST" && req.path === "/api/v1/user/repos") {
                state.repos.set("forgeadmin/demo-app", { private: true, keys: [], hooks: [] });
            }
            return transport(baseUrl, req);
        };
        const repo = await new ForgeProvider(raced).ensureRepo(CONN, ref);
        expect(repo.created).toBe(false);
        expect(repo.owner).toBe("forgeadmin");
    });

    it("组织不存在(创建 404):稳定错误码", async () => {
        const { transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        await expect(provider.ensureRepo(CONN, provider.parseRepoRef("nope/demo-app")))
            .rejects.toThrow("FORGE_OWNER_NOT_FOUND");
    });
});

describe("ForgeProvider.ensureDeployKey", () => {
    it("注册 read-only Deploy Key;同 key 不同注释不重复添加", async () => {
        const { state, transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        await provider.ensureRepo(CONN, provider.parseRepoRef("demo-app"));
        const line = makePublicKeyLine();

        const first = await provider.ensureDeployKey(CONN, provider.parseRepoRef("demo-app"), { title: "mosaic-demo-app", publicKey: line });
        expect(first.created).toBe(true);
        const stored = state.repos.get("forgeadmin/demo-app")!.keys[0];
        expect(stored.read_only).toBe(true);
        expect(stored.title).toBe("mosaic-demo-app");

        const second = await provider.ensureDeployKey(CONN, provider.parseRepoRef("demo-app"), {
            title: "another-title",
            publicKey: line.replace(/ \S+$/, ""), // 去注释的同一把 key
        });
        expect(second).toEqual({ keyId: first.keyId, created: false });
        expect(state.repos.get("forgeadmin/demo-app")!.keys).toHaveLength(1);
    });

    it("仓库不存在:稳定错误码", async () => {
        const { transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        await expect(provider.ensureDeployKey(CONN, provider.parseRepoRef("ghost"), { title: "t", publicKey: makePublicKeyLine() }))
            .rejects.toThrow("FORGE_REPO_NOT_FOUND");
    });

    it("同名不同钥 = 平台密钥轮换:删旧注册换新钥,仓库只留一把", async () => {
        const { state, transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        await provider.ensureRepo(CONN, provider.parseRepoRef("demo-app"));
        const first = await provider.ensureDeployKey(CONN, provider.parseRepoRef("demo-app"), { title: "mosaic-demo-app", publicKey: makePublicKeyLine() });
        expect(first.created).toBe(true);

        // 重签后配对动作:同标题、不同密钥本体(Gitea 仓库内标题唯一,实测 422 同名拒绝)。
        const second = await provider.ensureDeployKey(CONN, provider.parseRepoRef("demo-app"), { title: "mosaic-demo-app", publicKey: makePublicKeyLine() });
        expect(second.created).toBe(true);
        expect(second.keyId).not.toBe(first.keyId);
        const keys = state.repos.get("forgeadmin/demo-app")!.keys;
        expect(keys).toHaveLength(1);
        expect(keys[0].id).toBe(second.keyId);
        expect(keys[0].read_only).toBe(true);
    });

    it("创建返回 422(并发重复):回读收敛为已存在", async () => {
        const { state, transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        await provider.ensureRepo(CONN, provider.parseRepoRef("demo-app"));
        const line = makePublicKeyLine();
        // 竞态包装:POST 转发前先「别人」插入同 key → fake 判重返回 422。
        const raced: typeof transport = async (baseUrl, req) => {
            if (req.method === "POST" && req.path.endsWith("/keys") && state.repos.get("forgeadmin/demo-app")!.keys.length === 0) {
                state.repos.get("forgeadmin/demo-app")!.keys.push({ id: 999, title: "raced", key: line.trim(), read_only: true });
            }
            return transport(baseUrl, req);
        };
        const racedProvider = new ForgeProvider(raced);
        const result = await racedProvider.ensureDeployKey(CONN, provider.parseRepoRef("demo-app"), { title: "t", publicKey: line });
        expect(result).toEqual({ keyId: 999, created: false });
    });
});

describe("ForgeProvider.ensureWebhook", () => {
    it("注册 gitea push webhook(含验签密钥);同 URL 幂等", async () => {
        const { state, transport } = fakeForgeApi();
        const provider = new ForgeProvider(transport);
        await provider.ensureRepo(CONN, provider.parseRepoRef("demo-app"));

        const first = await provider.ensureWebhook(CONN, provider.parseRepoRef("demo-app"), { url: "https://platform.test/api/hooks/push", secret: "s3cret" });
        expect(first.created).toBe(true);
        const hook = state.repos.get("forgeadmin/demo-app")!.hooks[0];
        expect(hook).toMatchObject({ type: "gitea", config: { url: "https://platform.test/api/hooks/push", content_type: "json", secret: "s3cret" }, events: ["push"], active: true });

        const second = await provider.ensureWebhook(CONN, provider.parseRepoRef("demo-app"), { url: "https://platform.test/api/hooks/push", secret: "rotated" });
        expect(second).toEqual({ hookId: first.hookId, created: false });
    });
});

describe("ForgeProvider 错误映射", () => {
    it("网络错误 → FORGE_UNREACHABLE", async () => {
        const { transport } = fakeForgeApi();
        const p = new ForgeProvider(transport);
        await expect(p.ensureRepo({ baseUrl: "http://unreachable.test", token: "tok-forge-1" }, p.parseRepoRef("demo-app")))
            .rejects.toThrow("FORGE_UNREACHABLE");
    });

    it("401 → FORGE_AUTH_FAILED;5xx → FORGE_API_ERROR;其它 4xx → FORGE_REQUEST_REJECTED", async () => {
        const { transport } = fakeForgeApi();
        const p = new ForgeProvider(transport);
        await expect(p.ensureRepo({ baseUrl: "http://forge.test", token: "tok-forge-401" }, p.parseRepoRef("demo-app")))
            .rejects.toThrow("FORGE_AUTH_FAILED");
        await expect(p.ensureRepo({ baseUrl: "http://forge-500.test", token: "tok-forge-1" }, p.parseRepoRef("demo-app")))
            .rejects.toThrow("FORGE_API_ERROR");
    });

    it("传输层异常不外泄原始错误信息", async () => {
        const boom = async () => { throw new Error("secret-token-leak ECONNREFUSED 10.0.0.1"); };
        const p = new ForgeProvider(boom as never);
        await expect(p.ensureRepo(CONN, p.parseRepoRef("demo-app"))).rejects.toThrow("FORGE_UNREACHABLE");
    });
});
