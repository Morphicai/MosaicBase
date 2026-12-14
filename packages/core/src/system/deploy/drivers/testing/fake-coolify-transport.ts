import { HttpTransport, SupplierHttpRequest, SupplierHttpResponse } from "../http-transport";
import { createPublicKey } from "node:crypto";
import { toAuthorizedKeyLine } from "../../codesource/ssh-public-key";

/**
 * 内存版 Coolify REST v1:实现 Driver 消费的端点子集。
 * 双重用途:①一致性套件对 coolify-api Driver 的契约验证;
 * ②模块启动自检的注册门(不触网)。真实实例实测另行记录,不以此替代。
 */
export function fakeCoolifyApi() {
    interface StoredApp {
        uuid: string; name: string; project: string; environment: string; domains: string[]; fqdn: string | null;
        status: string; envs: Record<string, string>;
        storages: Map<string, { uuid: string; name: string; mount: string }>;
        logs: string[]; git_repository?: string; git_branch?: string; private_key_id?: number;
    }
    const apps = new Map<string, StoredApp>();
    const deployments = new Map<string, { deployment_uuid: string; status: string; logs: string }>();
    const privateKeys = new Map<string, string>();
    const keyDescriptions = new Map<string, string>();
    const environments = new Map<string, { project: string; name: string }>();
    let seq = 0;

    const json = (status: number, body: unknown): SupplierHttpResponse => ({ status, body });
    const view = (app: StoredApp) => ({ uuid: app.uuid, name: app.name, domains: app.domains, fqdn: app.fqdn, status: app.status,
        git_repository: app.git_repository, git_branch: app.git_branch, private_key_id: app.private_key_id });

    const transport: HttpTransport = async (baseUrl, req: SupplierHttpRequest) => {
        if (baseUrl.includes("unreachable.test")) throw new Error("ECONNREFUSED");
        if (req.token !== "tok-123") return json(401, { message: "Unauthenticated." });

        const { method, path } = req;
        const [pathname, query] = path.split("?");
        const params = new URLSearchParams(query ?? "");

        if (method === "GET" && pathname === "/api/v1/teams/current") return json(200, { id: 1 });
        if (method === "GET" && /^\/api\/v1\/(projects|servers)\/[^/]+$/.test(pathname)) return json(200, { uuid: pathname.split("/").pop() });
        if (method === "GET" && pathname.startsWith("/api/v1/deployments/")) {
            const deployment = deployments.get(decodeURIComponent(pathname.slice("/api/v1/deployments/".length)));
            return deployment ? json(200, deployment) : json(404, { message: "Deployment not found." });
        }

        if (pathname === "/api/v1/security/keys" && method === "GET") {
            return json(200, [...keyDescriptions.entries()].map(([uuid, description]) => {
                let publicKey: string | null = null;
                try { publicKey = toAuthorizedKeyLine(createPublicKey(privateKeys.get(uuid)!).export({ type: "spki", format: "pem" }).toString()); }
                catch { /* Older fixtures use placeholder private key material. */ }
                return { id: Number(uuid.slice(3)), uuid, description, public_key: publicKey };
            }));
        }
        if (method === "POST" && pathname === "/api/v1/security/keys") {
            const body = req.body as { private_key?: string; description?: string };
            const description = String(body.description ?? "");
            // 真实实例对重复描述判重拒绝(2026-11-10 实测)。
            if ([...keyDescriptions.values()].includes(description)) {
                return json(422, { message: "Key already exists with this description." });
            }
            const uuid = `pk-${++seq}`;
            privateKeys.set(uuid, String(body.private_key ?? ""));
            keyDescriptions.set(uuid, description);
            return json(201, { uuid });
        }
        // 真实实例:应用必须落在既有环境;按名补建(2026-11-06 实测对齐)。
        const envMatch = /^\/api\/v1\/projects\/([^/]+)\/environments$/.exec(pathname);
        if (envMatch && method === "GET") {
            return json(200, [...environments.values()].filter((p) => p.project === envMatch[1]));
        }
        if (envMatch && method === "POST") {
            const name = String((req.body as { name?: string }).name ?? "");
            if (!name) return json(422, { message: "name required" });
            environments.set(`${envMatch[1]}:${name}`, { project: envMatch[1], name });
            return json(201, { name });
        }
        // 真实实例:环境详情只列出该环境的资源(4.7.3 与 4.7.10 同形);团队级应用列表不提供按名过滤,Driver 不再读取。
        const detailMatch = /^\/api\/v1\/projects\/([^/]+)\/([^/]+)$/.exec(pathname);
        if (detailMatch && method === "GET") {
            const [project, environment] = [detailMatch[1], decodeURIComponent(detailMatch[2])];
            if (![...environments.values()].some((e) => e.project === project && e.name === environment))
                return json(404, { message: "Environment not found." });
            return json(200, { name: environment, uuid: `${project}:${environment}`,
                applications: [...apps.values()].filter((a) => a.project === project && a.environment === environment).map(view),
                postgresqls: [], redis: [], mongodbs: [], mysqls: [], mariadbs: [], services: [] });
        }
        if (method === "POST" && (pathname === "/api/v1/applications/public"
            || pathname === "/api/v1/applications/private-deploy-key"
            || pathname === "/api/v1/applications/dockerimage")) {
            const body = req.body as Record<string, unknown>;
            const name = String(body.name ?? "");
            if ([...apps.values()].some((a) => a.name === name)) return json(422, { message: "Application name already exists." });
            const domains = String(body.domains ?? "").split(",").map((d) => d.trim()).filter((d) => d.length > 0);
            const app: StoredApp = {
                uuid: `app-${++seq}`, name, project: String(body.project_uuid ?? ""), environment: String(body.environment_name ?? ""), domains,
                fqdn: domains[0] ?? null,
                status: "exited:stopped", envs: {}, storages: new Map(), logs: [],
                git_repository: typeof body.git_repository === "string" ? body.git_repository : undefined,
                git_branch: typeof body.git_branch === "string" ? body.git_branch : undefined,
                private_key_id: typeof body.private_key_uuid === "string" ? Number(body.private_key_uuid.slice(3)) : undefined,
            };
            apps.set(app.uuid, app);
            return json(201, view(app));
        }

        const appMatch = pathname.match(/^\/api\/v1\/applications\/([^/]+)(\/.*)?$/);
        if (appMatch) {
            const app = apps.get(appMatch[1]);
            const sub = appMatch[2] ?? "";
            if (!app) return json(404, { message: "Application not found." });

            if (method === "GET" && sub === "") return json(200, view(app));
            if (method === "PATCH" && sub === "") {
                const body = req.body as { domains?: string };
                if (typeof body.domains === "string") {
                    app.domains = body.domains.split(",").map((d) => d.trim()).filter((d) => d.length > 0);
                    app.fqdn = app.domains[0] ?? null;
                }
                return json(200, { uuid: app.uuid });
            }
            if (method === "PATCH" && sub === "/envs/bulk") {
                const { data } = req.body as { data: { key: string; value: string; is_literal?: boolean; is_shown_once?: boolean }[] };
                if (!Array.isArray(data) || !data.length) return json(400, { message: "Bulk data is required." });
                for (const item of data) app.envs[item.key] = item.value;
                return json(201, data.map(({ key }) => ({ key })));
            }
            if (method === "GET" && sub === "/storages") {
                return json(200, { persistent_storages: [...app.storages.values()].map(({ uuid, name, mount }) => ({ uuid, name, mount_path: mount })), file_storages: [] });
            }
            if (method === "POST" && sub === "/storages") {
                const body = req.body as { type: string; name: string; mount_path: string };
                if (body.type !== "persistent") return json(422, { message: "Missing persistent storage type." });
                const uuid = `st-${++seq}`;
                app.storages.set(uuid, { uuid, name: `${app.uuid}-${body.name}`, mount: body.mount_path });
                return json(201, { uuid });
            }
            if (method === "GET" && sub === "/logs") {
                return json(200, { logs: app.logs.join("\n") });
            }
            if (method === "POST" && sub === "/stop") {
                app.status = "exited:stopped";
                return json(200, { uuid: app.uuid });
            }
            if (method === "POST" && (sub === "/start" || sub === "/restart")) {
                app.status = "running:healthy";
                return json(200, { uuid: app.uuid });
            }
            if (method === "DELETE" && sub === "") {
                apps.delete(app.uuid);
                return json(200, { uuid: app.uuid });
            }
        }

        if (method === "POST" && pathname === "/api/v1/deploy") {
            const app = apps.get(params.get("uuid") ?? "");
            if (!app) return json(404, { message: "Application not found." });
            const broken = (app.git_repository ?? "").includes("broken");
            app.status = broken ? "exited:failed" : "running:healthy";
            app.logs = broken
                ? ["Cloning repository...", "npm ERR! code ELIFECYCLE", "npm ERR! Failed at the install stage", "Build failed"]
                : [];
            // 真实形态(Coolify 4.7.3 DeployController::by_uuids):
            // { deployments: [{ message, resource_uuid, deployment_uuid }] }
            const deployment_uuid = `dep-${++seq}`;
            deployments.set(deployment_uuid, { deployment_uuid, status: broken ? "failed" : "finished", logs: JSON.stringify(app.logs.map(output => ({ output }))) });
            return json(200, { deployments: [{ message: "Deployment request queued.", resource_uuid: app.uuid, deployment_uuid }] });
        }

        return json(404, { message: `unhandled ${method} ${pathname}` });
    };

    return transport;
}
