import { HttpTransport, SupplierHttpRequest, SupplierHttpResponse } from "../../drivers/http-transport";

/**
 * 内存版 Gitea/Forgejo v1 API:实现 ForgeProvider 消费的端点子集。
 * 用途:provider 与 prepare-repo 服务逻辑的单测,不触网。
 * 约定:token "tok-forge-1" 有效;"tok-forge-401" → 401;
 * baseUrl 含 unreachable.test → 网络错误;含 forge-500.test → 500。
 */
export interface FakeForgeState {
    login: string;
    /** owner/repo → 仓库记录。 */
    repos: Map<string, {
        private: boolean;
        keys: Array<{ id: number; title: string; key: string; read_only: boolean }>;
        hooks: Array<{ id: number; type: string; config: { url: string; content_type: string; secret: string }; events: string[]; active: boolean }>;
    }>;
    orgs: Set<string>;
    requests: SupplierHttpRequest[];
}

export function fakeForgeApi(initial?: Partial<Pick<FakeForgeState, "login" | "orgs">>) {
    const state: FakeForgeState = {
        login: initial?.login ?? "forgeadmin",
        repos: new Map(),
        orgs: initial?.orgs ?? new Set(),
        requests: [],
    };
    let seq = 0;

    const json = (status: number, body: unknown): SupplierHttpResponse => ({ status, body });
    const repoView = (owner: string, name: string, record: FakeForgeState["repos"] extends Map<string, infer V> ? V : never) => ({
        full_name: `${owner}/${name}`,
        clone_url: `https://forge.test/${owner}/${name}.git`,
        ssh_url: `ssh://git@forge.test:22/${owner}/${name}.git`,
        html_url: `https://forge.test/${owner}/${name}`,
        private: record.private,
    });

    const transport: HttpTransport = async (baseUrl, req) => {
        state.requests.push(req);
        if (baseUrl.includes("unreachable.test")) throw new Error("ECONNREFUSED");
        if (baseUrl.includes("forge-500.test")) return json(500, { message: "boom" });
        if (req.token === "tok-forge-401") return json(401, { message: "Unauthenticated." });
        if (req.token !== "tok-forge-1") return json(401, { message: "Unauthenticated." });

        const { method, path } = req;
        const body = (req.body ?? {}) as Record<string, unknown>;

        if (method === "GET" && path === "/api/v1/user") return json(200, { login: state.login });

        if (method === "GET" && path === "/api/v1/user/repos") {
            return json(200, [...state.repos.entries()].filter(([k]) => k.startsWith(`${state.login}/`)).map(([k, v]) => repoView(state.login, k.split("/")[1], v)));
        }
        if (method === "POST" && path === "/api/v1/user/repos") {
            const name = String(body.name ?? "");
            const owner = state.login;
            if (state.repos.has(`${owner}/${name}`)) return json(422, { message: "The repository with the same name already exists." });
            state.repos.set(`${owner}/${name}`, { private: body.private !== false, keys: [], hooks: [] });
            return json(201, repoView(owner, name, state.repos.get(`${owner}/${name}`)!));
        }

        const orgMatch = /^\/api\/v1\/orgs\/([^/]+)\/repos$/.exec(path);
        if (orgMatch && method === "POST") {
            const owner = decodeURIComponent(orgMatch[1]);
            if (!state.orgs.has(owner)) return json(404, { message: "Not Found" });
            const name = String(body.name ?? "");
            if (state.repos.has(`${owner}/${name}`)) return json(422, { message: "The repository with the same name already exists." });
            state.repos.set(`${owner}/${name}`, { private: body.private !== false, keys: [], hooks: [] });
            return json(201, repoView(owner, name, state.repos.get(`${owner}/${name}`)!));
        }

        // /keys/{id} 先于三段 repoMatch 处理(轮换删旧钥)。
        const keyIdMatch = /^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/keys\/(\d+)$/.exec(path);
        if (keyIdMatch && method === "DELETE") {
            const record = state.repos.get(`${decodeURIComponent(keyIdMatch[1])}/${decodeURIComponent(keyIdMatch[2])}`);
            if (!record) return json(404, { message: "Not Found" });
            const before = record.keys.length;
            record.keys = record.keys.filter((k) => String(k.id) !== keyIdMatch[3]);
            return record.keys.length < before ? { status: 204, body: null } : json(404, { message: "Not Found" });
        }

        const repoMatch = /^\/api\/v1\/repos\/([^/]+)\/([^/]+)(\/(keys|hooks))?$/.exec(path);
        if (repoMatch) {
            const owner = decodeURIComponent(repoMatch[1]);
            const name = decodeURIComponent(repoMatch[2]);
            const sub = repoMatch[4];
            const record = state.repos.get(`${owner}/${name}`);
            if (!record) return json(404, { message: "Not Found" });

            if (!sub && method === "GET") return json(200, repoView(owner, name, record));

            if (sub === "keys" && method === "GET") return json(200, record.keys.map(({ id, title, key, read_only }) => ({ id, title, key, read_only })));
            if (sub === "keys" && method === "POST") {
                const key = String(body.key ?? "").trim();
                const title = String(body.title ?? "");
                if (!key.includes("ssh-")) return json(422, { message: "invalid key" });
                // 真实 Gitea:仓库内 key 标题唯一(实测 422 "same name");内容重复也拒绝。
                if (record.keys.some((k) => k.title === title)) return json(422, { message: "A key with the same name already exists" });
                if (record.keys.some((k) => k.key === key)) return json(422, { message: "key already exists" });
                const id = ++seq;
                record.keys.push({ id, title, key, read_only: body.read_only === true });
                return json(201, { id, title, key, read_only: body.read_only === true });
            }

            if (sub === "hooks" && method === "GET") {
                return json(200, record.hooks.map((h) => ({ id: h.id, type: h.type, config: { url: h.config.url, content_type: h.config.content_type }, events: h.events, active: h.active })));
            }
            if (sub === "hooks" && method === "POST") {
                const config = (body.config ?? {}) as { url?: unknown; content_type?: unknown; secret?: unknown };
                const url = String(config.url ?? "");
                if (!url) return json(422, { message: "url required" });
                if (record.hooks.some((h) => h.config.url === url)) return json(422, { message: "hook already exists" });
                const id = ++seq;
                record.hooks.push({
                    id,
                    type: String(body.type ?? "gitea"),
                    config: { url, content_type: String(config.content_type ?? "json"), secret: String(config.secret ?? "") },
                    events: (body.events as string[] | undefined) ?? [],
                    active: body.active === true,
                });
                return json(201, { id, type: body.type, config: { url, content_type: config.content_type }, events: body.events, active: body.active });
            }
        }

        return json(404, { message: "Not Found" });
    };

    return { state, transport };
}
