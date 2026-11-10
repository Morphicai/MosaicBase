import {
    BadRequestException,
    ForbiddenException,
    NotFoundException,
    ServiceUnavailableException,
    UnauthorizedException,
} from "@nestjs/common";
import { HttpTransport, fetchTransport, SupplierHttpRequest, SupplierHttpResponse } from "../drivers/http-transport";
import { authorizedKeyBlob } from "./ssh-public-key";

/**
 * 内置 forge 代码源 provider(openspec code-source-integration 任务 7.1)。
 *
 * Gitea v1 API 客户端——Forgejo 共享同一套 v1 API,驱动层通吃
 * (设计 D7:hard fork 后选定不换,Gitea/Forgejo 双兼容)。职责边界:
 *   - ensureRepo:建仓(幂等,已存在/并发冲突都收敛为「存在」)
 *   - ensureDeployKey:把平台签发的 Deploy Key 公钥注册到仓库
 *     (read-only;D4 通道——私钥只进供应商,公钥只进代码源)
 *   - ensureWebhook:同信任域 push webhook 幂等注册(二期 push 自动部署的入站)
 * 凭据(token)由调用方从密钥管理解析后经连接对象传入,本类不落任何秘密;
 * 真实网络经 HttpTransport 注入,测试喂内存实现,不触网。
 */

export interface ForgeConnection {
    /** forge 根地址(如 https://git.example.com)。 */
    baseUrl: string;
    /** API token(密钥管理解析后的明文,仅在传输层使用)。 */
    token: string;
}

export interface ForgeRepoRef {
    /** 缺省 = token 所属用户;显式给出且 ≠ 登录用户时按组织建仓。 */
    owner: string | null;
    repo: string;
}

export interface ForgeRepoView {
    owner: string;
    name: string;
    /** https 克隆地址。 */
    cloneUrl: string;
    /** ssh 克隆地址(Deploy Key 拉取用这个形态)。 */
    sshUrl: string;
    htmlUrl: string;
    created: boolean;
}

export interface EnsureDeployKeyInput {
    title: string;
    /** authorized_keys 行格式(ssh-public-key.ts 产出)。 */
    publicKey: string;
}

export interface EnsureWebhookInput {
    url: string;
    secret: string;
    /** 默认 push(二期 push 自动部署消费该事件)。 */
    events?: string[];
}

/** owner/repo 或裸 repo 名;URL 形态一律拒绝(调用方传全名,避免把 URL 当名字建仓)。 */
const REPO_FULLNAME_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)?$/;

export class ForgeProvider {
    constructor(private readonly transport: HttpTransport = fetchTransport) {}

    parseRepoRef(repoRef: string): ForgeRepoRef {
        const trimmed = (repoRef ?? "").trim();
        if (!REPO_FULLNAME_RE.test(trimmed) || trimmed.startsWith(".") || trimmed.endsWith(".")) {
            throw new BadRequestException("FORGE_REPO_REF_INVALID");
        }
        const slash = trimmed.indexOf("/");
        return slash === -1 ? { owner: null, repo: trimmed } : { owner: trimmed.slice(0, slash), repo: trimmed.slice(slash + 1) };
    }

    /** 建仓幂等:存在即返回 created:false;创建冲突(并发)回读收敛。 */
    async ensureRepo(conn: ForgeConnection, ref: ForgeRepoRef, opts?: { private?: boolean }): Promise<ForgeRepoView> {
        const owner = ref.owner ?? await this.loginName(conn);
        const existing = await this.getRepo(conn, owner, ref.repo);
        if (existing) return { ...existing, created: false };

        const isUser = owner.toLowerCase() === (ref.owner ? (await this.loginName(conn)) : owner).toLowerCase();
        const path = ref.owner === null || isUser ? "/api/v1/user/repos" : `/api/v1/orgs/${encodeURIComponent(owner)}/repos`;
        const res = await this.call(conn, "POST", path, { name: ref.repo, private: opts?.private ?? true });
        if (res.status === 409 || res.status === 422) {
            const again = await this.getRepo(conn, owner, ref.repo);
            if (again) return { ...again, created: false };
        }
        // 创建路径的 404 = owner/组织不存在(仓库缺失的 404 在 getRepo 已短路)。
        if (res.status === 404) throw new NotFoundException("FORGE_OWNER_NOT_FOUND");
        this.assertOk(res);
        const created = await this.getRepo(conn, owner, ref.repo);
        if (!created) throw new ServiceUnavailableException("FORGE_REPO_CREATE_UNVERIFIED");
        return { ...created, created: true };
    }

    /**
     * Deploy Key 幂等注册:按密钥本体(去注释)比对,已注册不重复添加;read-only。
     * 同名不同钥 = 平台密钥轮换(重签覆盖私钥引用后的配对动作):删旧注册换新钥,
     * 标题归平台管理(mosaic-* 约定),Gitea 对仓库内 key 标题唯一(实测 422 同名拒绝)。
     */
    async ensureDeployKey(conn: ForgeConnection, ref: ForgeRepoRef, input: EnsureDeployKeyInput): Promise<{ keyId: number; created: boolean }> {
        const owner = ref.owner ?? await this.loginName(conn);
        const path = `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(ref.repo)}/keys`;
        const listKeys = async () => {
            const list = await this.call(conn, "GET", path);
            if (list.status === 404) throw new NotFoundException("FORGE_REPO_NOT_FOUND");
            this.assertOk(list);
            return Array.isArray(list.body) ? list.body as Array<{ id?: unknown; key?: unknown; title?: unknown }> : [];
        };
        const find = async () => {
            const items = await listKeys();
            const blob = authorizedKeyBlob(input.publicKey);
            const hit = items.find((k) => typeof k.key === "string" && authorizedKeyBlob(k.key) === blob);
            return hit && typeof hit.id === "number" ? hit.id : null;
        };
        const existingId = await find();
        if (existingId !== null) return { keyId: existingId, created: false };

        // 轮换:同名(标题)但密钥本体不同 → 删旧注册,换上新钥。
        const stale = (await listKeys()).find((k) => k.title === input.title && typeof k.id === "number");
        if (stale) {
            const removed = await this.call(conn, "DELETE", `${path}/${encodeURIComponent(String(stale.id))}`);
            if (removed.status >= 300 && removed.status !== 404) this.assertOk(removed);
        }

        const res = await this.call(conn, "POST", path, { title: input.title, key: input.publicKey.trim(), read_only: true });
        if (res.status === 422) {
            const again = await find();
            if (again !== null) return { keyId: again, created: false };
        }
        this.assertOk(res);
        const body = res.body as { id?: unknown } | null;
        if (typeof body?.id !== "number") throw new ServiceUnavailableException("FORGE_API_ERROR");
        return { keyId: body.id, created: true };
    }

    /** webhook 幂等注册(按 URL 认同一条;同 URL 不同 secret 视为已配置不改,MVP 不做轮换)。 */
    async ensureWebhook(conn: ForgeConnection, ref: ForgeRepoRef, input: EnsureWebhookInput): Promise<{ hookId: number; created: boolean }> {
        const owner = ref.owner ?? await this.loginName(conn);
        const path = `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(ref.repo)}/hooks`;
        const find = async () => {
            const list = await this.call(conn, "GET", path);
            if (list.status === 404) throw new NotFoundException("FORGE_REPO_NOT_FOUND");
            this.assertOk(list);
            const items = Array.isArray(list.body) ? list.body as Array<{ id?: unknown; config?: { url?: unknown } }> : [];
            const hit = items.find((h) => h?.config?.url === input.url);
            return hit && typeof hit.id === "number" ? hit.id : null;
        };
        const existingId = await find();
        if (existingId !== null) return { hookId: existingId, created: false };

        const res = await this.call(conn, "POST", path, {
            type: "gitea",
            config: { url: input.url, content_type: "json", secret: input.secret },
            events: input.events ?? ["push"],
            active: true,
        });
        if (res.status === 422) {
            const again = await find();
            if (again !== null) return { hookId: again, created: false };
        }
        this.assertOk(res);
        const body = res.body as { id?: unknown } | null;
        if (typeof body?.id !== "number") throw new ServiceUnavailableException("FORGE_API_ERROR");
        return { hookId: body.id, created: true };
    }

    // ── 内部 ─────────────────────────────────────────────────────

    private async loginName(conn: ForgeConnection): Promise<string> {
        const res = await this.call(conn, "GET", "/api/v1/user");
        this.assertOk(res);
        const body = res.body as { login?: unknown } | null;
        if (typeof body?.login !== "string" || body.login.length === 0) throw new ServiceUnavailableException("FORGE_API_ERROR");
        return body.login;
    }

    private async getRepo(conn: ForgeConnection, owner: string, repo: string): Promise<Omit<ForgeRepoView, "created"> | null> {
        const res = await this.call(conn, "GET", `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
        if (res.status === 404) return null;
        this.assertOk(res);
        const body = res.body as Record<string, unknown> | null;
        const cloneUrl = typeof body?.clone_url === "string" ? body.clone_url : "";
        const sshUrl = typeof body?.ssh_url === "string" ? body.ssh_url : "";
        const htmlUrl = typeof body?.html_url === "string" ? body.html_url : "";
        if (!cloneUrl || !sshUrl || !htmlUrl) throw new ServiceUnavailableException("FORGE_API_ERROR");
        return { owner, name: repo, cloneUrl, sshUrl, htmlUrl };
    }

    private async call(conn: ForgeConnection, method: SupplierHttpRequest["method"], path: string, body?: unknown): Promise<SupplierHttpResponse> {
        try {
            return await this.transport(conn.baseUrl, { method, path, token: conn.token, body });
        } catch {
            // 网络层错误统一失联语义;具体连接错误不外泄(不打日志、不进响应)。
            throw new ServiceUnavailableException("FORGE_UNREACHABLE");
        }
    }

    /** 非 2xx 统一映射为稳定异常码(调用方与 UI 不解析供应商原文)。 */
    private assertOk(res: SupplierHttpResponse): void {
        if (res.status >= 200 && res.status < 300) return;
        if (res.status === 401) throw new UnauthorizedException("FORGE_AUTH_FAILED");
        if (res.status === 403) throw new ForbiddenException("FORGE_FORBIDDEN");
        if (res.status === 404) throw new NotFoundException("FORGE_REPO_NOT_FOUND");
        if (res.status >= 500) throw new ServiceUnavailableException("FORGE_API_ERROR");
        throw new BadRequestException("FORGE_REQUEST_REJECTED");
    }
}
