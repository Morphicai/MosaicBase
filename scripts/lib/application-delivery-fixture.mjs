import { createHash, createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createServer as createSocket } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Isolated synthetic suppliers for one application-delivery acceptance run.
 *
 * Everything here is loopback-only and lives for the duration of that run. Core
 * reaches these endpoints with its production drivers (CoolifyApiDriver over real
 * HTTP, the Gitea provider over real HTTP), so the contract path is exercised with
 * no external write. No credential, ticket or token is read from, or printed to,
 * the host environment.
 */

const sha = value => createHash("sha256").update(value).digest("hex");

async function listen(server) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return `http://127.0.0.1:${server.address().port}`;
}

function json(res, status, body) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
}

async function readJson(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    return raw ? JSON.parse(raw) : null;
}

function authorize(req, expected, scheme) {
    return (req.headers.authorization || "") === `${scheme} ${expected}`;
}

export function createDeliveryFixture({ coolifyToken, forgeToken }) {
    const repository = { id: "101", description: "isolated delivery fixture", commits: new Map(), keys: new Map(), keySequence: 0 };
    const coolify = {
        applications: new Map(), deployments: new Map(), environments: new Set(["production"]), keys: new Map(),
        sequence: 0, applicationSequence: 0, deploymentSequence: 0,
    };
    const fixture = {
        repository, coolify, commitSha: null, manifestYaml: "",
        applicationSource: { identity: "", routes: [], business: {}, entries: [
            { id: "home", type: "page", pathPattern: "/delivery-fixture" },
            { id: "reports", type: "page", pathPattern: "/delivery-fixture/reports" }] },
        requestLog: [], pendingBuild: null, pendingBuildOutcome: null,
    };

    function note(request) {
        fixture.requestLog.push({ at: new Date().toISOString(), ...request });
        if (fixture.requestLog.length > 500) fixture.requestLog.shift();
    }

    function repositoryView() {
        return {
            id: 101, owner: { id: 7, login: "fixture-org", username: "fixture-org", type: "Organization" },
            name: "delivery-fixture", full_name: "fixture-org/delivery-fixture", description: repository.description,
            private: true, internal: false, archived: false, empty: fixture.commitSha === null,
            default_branch: fixture.commitSha ? "main" : null, ssh_url: "git@fixture.test:fixture-org/delivery-fixture.git",
            html_url: "https://fixture.test/fixture-org/delivery-fixture",
        };
    }

    function branchesView() {
        return fixture.commitSha ? [{ name: "main", commit: { id: fixture.commitSha } }] : [];
    }

    function keyView(key) {
        return { id: key.id, title: key.title, key: key.key, read_only: key.read_only, created_at: "2026-01-01T00:00:00Z" };
    }

    const forgeServer = createServer(async (req, res) => {
        try {
            const url = new URL(req.url, "http://fixture");
            const path = decodeURIComponent(url.pathname);
            if (!authorize(req, forgeToken, "token")) return json(res, 401, { message: "token required" });
            note({ supplier: "forge", method: req.method, path });
            if (req.method === "GET" && path === "/api/v1/user") return json(res, 200, { id: 7, login: "fixture-org", username: "fixture-org" });
            if (req.method === "GET" && path === "/api/v1/version") return json(res, 200, { version: "1.22.6" });
            if (req.method === "GET" && path === "/api/v1/user/orgs") return json(res, 200, [{ id: 7, name: "fixture-org", username: "fixture-org" }]);
            if (req.method === "GET" && path === "/api/v1/orgs/fixture-org") return json(res, 200, { id: 7, name: "fixture-org", username: "fixture-org" });
            if (req.method === "GET" && path === "/api/v1/orgs/fixture-org/repos") return json(res, 200, [repositoryView()]);
            if (req.method === "GET" && path === "/api/v1/repositories/101") return json(res, 200, repositoryView());
            const repo = /^\/api\/v1\/repos\/fixture-org\/delivery-fixture(.*)$/.exec(path);
            if (!repo) return json(res, 404, { message: "not found" });
            const sub = repo[1];
            if (req.method === "PATCH" && sub === "") {
                const body = await readJson(req);
                if (!body || typeof body.description !== "string" || Object.keys(body).some(key => key !== "description"))
                    return json(res, 400, { message: "invalid description" });
                repository.description = body.description;
                return json(res, 200, repositoryView());
            }
            if (req.method === "GET" && sub === "/branches") return json(res, 200, branchesView());
            if (req.method === "GET" && sub === "/contents/mosaic.app.yaml") {
                const ref = String(url.searchParams.get("ref") ?? "").toLowerCase();
                const commit = repository.commits.get(ref);
                if (!ref || !commit) return json(res, 404, { message: "commit not found" });
                return json(res, 200, { type: "file", path: "mosaic.app.yaml", encoding: "base64",
                    content: Buffer.from(commit.manifestYaml).toString("base64") });
            }
            if (req.method === "GET" && sub === "/keys") return json(res, 200, [...repository.keys.values()].map(keyView));
            if (req.method === "POST" && sub === "/keys") {
                const body = await readJson(req);
                const key = { id: String(++repository.keySequence), title: body.title, key: body.key, read_only: true };
                repository.keys.set(key.id, key);
                return json(res, 201, keyView(key));
            }
            const keyMatch = /^\/keys\/([0-9]+)$/.exec(sub);
            if (keyMatch) {
                const key = repository.keys.get(keyMatch[1]);
                if (!key) return json(res, 404, { message: "Deploy key not found" });
                if (req.method === "GET") return json(res, 200, keyView(key));
                if (req.method === "DELETE") { repository.keys.delete(key.id); return res.writeHead(204).end(); }
            }
            return json(res, 404, { message: "not found" });
        } catch {
            return json(res, 500, { message: "fixture error" });
        }
    });

    const applicationView = application => ({ uuid: application.uuid, name: application.name, id: application.id,
        domains: application.domains, fqdn: application.fqdn ?? application.domains[0] ?? null, status: application.status,
        git_repository: application.git_repository, git_branch: application.git_branch,
        private_key_id: application.privateKey ? Number(application.privateKey.slice(3)) : null });

    const coolifyServer = createServer(async (req, res) => {
        try {
            const url = new URL(req.url, "http://fixture");
            const path = decodeURIComponent(url.pathname);
            if (!authorize(req, coolifyToken, "Bearer")) return json(res, 401, { message: "Unauthenticated." });
            note({ supplier: "coolify", method: req.method, path });
            if (req.method === "GET" && path === "/api/v1/teams/current") return json(res, 200, { id: 1 });
            if (req.method === "GET" && /^\/api\/v1\/(?:projects|servers)\/[^/]+$/.test(path))
                return json(res, 200, { uuid: path.split("/").pop(), name: "fixture", status: "running" });
            const environment = /^\/api\/v1\/projects\/([^/]+)\/environments$/.exec(path);
            if (environment && req.method === "GET")
                return json(res, 200, [...coolify.environments].map(name => ({ name, id: name })));
            if (environment && req.method === "POST") {
                const body = await readJson(req);
                coolify.environments.add(String(body.name));
                return json(res, 201, { name: body.name });
            }
            const detail = /^\/api\/v1\/projects\/([^/]+)\/([^/]+)$/.exec(path);
            if (detail && req.method === "GET") {
                const environmentName = decodeURIComponent(detail[2]);
                if (!coolify.environments.has(environmentName))
                    return json(res, 404, { message: "Environment not found." });
                return json(res, 200, { name: environmentName, uuid: `${detail[1]}:${environmentName}`,
                    applications: [...coolify.applications.values()]
                        .filter(app => app.project === detail[1] && app.environment === environmentName).map(applicationView),
                    postgresqls: [], redis: [], mongodbs: [], mysqls: [], mariadbs: [], services: [] });
            }
            if (req.method === "GET" && path === "/api/v1/security/keys")
                return json(res, 200, [...coolify.keys.values()].map(key => ({
                    id: Number(key.uuid.slice(3)), uuid: key.uuid, description: key.description, public_key: key.publicKey })));
            if (req.method === "POST" && path === "/api/v1/security/keys") {
                const body = await readJson(req);
                if ([...coolify.keys.values()].some(key => key.description === body.description))
                    return json(res, 422, { message: "Key already exists with this description." });
                const uuid = `pk-${++coolify.sequence}`;
                // Coolify derives the public key from the submitted private key; the platform
                // later reads it back to prove the supplier holds the repository-authorized key.
                let publicKey = "";
                try {
                    const privateKey = createPrivateKey({ key: String(body.private_key ?? ""), format: "pem" });
                    if (privateKey.asymmetricKeyType === "ed25519") {
                        // Real Coolify returns an authorized_keys line. Reproduce the same SPKI →
                        // SSH wire conversion the platform uses so the read-back proof matches.
                        const der = createPublicKey(privateKey).export({ type: "spki", format: "der" });
                        const raw = der.subarray(12);
                        const alg = Buffer.from("ssh-ed25519");
                        const wire = Buffer.concat([Buffer.from([0, 0, 0, alg.length]), alg,
                            Buffer.from([0, 0, 0, raw.length]), raw]);
                        publicKey = "ssh-ed25519 " + wire.toString("base64");
                    }
                } catch { publicKey = ""; }
                coolify.keys.set(uuid, { uuid, description: String(body.description ?? ""),
                    publicKey });
                return json(res, 201, { id: Number(uuid.slice(3)), uuid, description: body.description });
            }
            if (req.method === "POST" && ["/api/v1/applications/public", "/api/v1/applications/private-deploy-key",
                "/api/v1/applications/dockerimage"].includes(path)) {
                const body = await readJson(req);
                const name = String(body.name ?? "");
                if ([...coolify.applications.values()].some(app => app.name === name))
                    return json(res, 422, { message: "Application name already exists." });
                const application = {
                    uuid: `app-${++coolify.applicationSequence}`, name, project: String(body.project_uuid ?? ""),
                    environment: String(body.environment_name ?? ""), id: coolify.applicationSequence,
                    domains: String(body.domains ?? "").split(",").map(value => value.trim()).filter(Boolean),
                    status: "exited:stopped", envs: {}, storages: new Map(), logs: [],
                    git_repository: body.git_repository, git_branch: body.git_branch,
                    privateKey: body.private_key_uuid ?? null, keyDescription: null, publicKey: null, deployments: [],
                    buildPack: body.build_pack, healthCheckPath: body.health_check_path ?? null,
                };
                const privateKey = body.private_key_uuid ? coolify.keys.get(body.private_key_uuid) : null;
                application.keyDescription = privateKey?.description ?? null;
                application.publicKey = privateKey?.publicKey ?? null;
                coolify.applications.set(application.uuid, application);
                return json(res, 201, applicationView(application));
            }
            const appMatch = path.match(/^\/api\/v1\/applications\/([^/]+)(\/.*)?$/);
            if (appMatch) {
                const application = coolify.applications.get(appMatch[1]);
                const sub = appMatch[2] ?? "";
                if (!application) return json(res, 404, { message: "Application not found." });
                if (req.method === "GET" && sub === "") return json(res, 200, applicationView(application));
                if (req.method === "PATCH" && sub === "") {
                    const body = await readJson(req);
                    if (typeof body.domains === "string")
                        application.domains = body.domains.split(",").map(value => value.trim()).filter(Boolean);
                    return json(res, 200, { uuid: application.uuid });
                }
                if (req.method === "PATCH" && sub === "/envs/bulk") {
                    const body = await readJson(req);
                    if (!Array.isArray(body.data) || !body.data.length)
                        return json(res, 400, { message: "Bulk data is required." });
                    for (const item of body.data) application.envs[item.key] = item.value;
                    return json(res, 201, body.data.map(({ key }) => ({ key })));
                }
                if (req.method === "GET" && sub === "/storages")
                    return json(res, 200, { persistent_storages: [...application.storages.values()]
                        .map(({ uuid, name, mount }) => ({ uuid, name, mount_path: mount })), file_storages: [] });
                if (req.method === "POST" && sub === "/storages") {
                    const body = await readJson(req);
                    const uuid = `st-${++coolify.sequence}`;
                    application.storages.set(uuid, { uuid, name: `${application.uuid}-${body.name}`, mount: body.mount_path });
                    return json(res, 201, { uuid });
                }
                if (req.method === "GET" && sub === "/logs") return json(res, 200, { logs: application.logs.join("\n") });
                if (req.method === "POST" && sub === "/stop") { application.status = "exited:stopped"; return json(res, 200, { uuid: application.uuid }); }
                if (req.method === "POST" && ["/start", "/restart"].includes(sub)) {
                    application.status = "running:healthy";
                    return json(res, 200, { uuid: application.uuid });
                }
                if (req.method === "DELETE" && sub === "") { coolify.applications.delete(application.uuid); return json(res, 200, { uuid: application.uuid }); }
            }
            if (req.method === "GET" && path.startsWith("/api/v1/deployments/")) {
                const ref = decodeURIComponent(path.slice("/api/v1/deployments/".length));
                const deployment = coolify.deployments.get(ref);
                return deployment ? json(res, 200, deployment) : json(res, 404, { message: "Deployment not found." });
            }
            if (req.method === "POST" && path === "/api/v1/deploy") {
                const application = coolify.applications.get(url.searchParams.get("uuid") ?? "");
                if (!application) return json(res, 404, { message: "Application not found." });
                const outcome = fixture.pendingBuild ?? "success";
                fixture.pendingBuild = null;
                const ref = `dep-${++coolify.deploymentSequence}`;
                if (outcome === "success") {
                    application.status = "running:healthy";
                    application.logs = [];
                    // The supplier resolves the declared domain to this application; in the isolated
                    // fixture that address is the loopback origin serving the declaration.
                    application.fqdn = fixture.applicationOrigin;
                    if (application.envs.MOSAIC_DEPLOYMENT_IDENTITY)
                        fixture.applicationSource.identity = application.envs.MOSAIC_DEPLOYMENT_IDENTITY;
                } else {
                    application.status = "exited:failed";
                    application.logs = ["Cloning repository...", "npm ERR! code ELIFECYCLE",
                        "npm ERR! Failed at the install stage", "Build failed"];
                }
                coolify.deployments.set(ref, {
                    deployment_uuid: ref, status: outcome === "success" ? "finished" : "failed",
                    resource_uuid: application.uuid, application_uuid: application.uuid, application_id: application.id,
                    commit: fixture.commitSha, deployment_url: `http://127.0.0.1/deployment/${ref}`,
                    logs: JSON.stringify(application.logs.map(output => ({ output }))),
                });
                return json(res, 200, { deployments: [{ message: "Deployment request queued.",
                    resource_uuid: application.uuid, deployment_uuid: ref }] });
            }
            return json(res, 404, { message: `unhandled ${req.method} ${path}` });
        } catch {
            return json(res, 500, { message: "fixture error" });
        }
    });

    const applicationServer = createServer((req, res) => {
        try {
            const url = new URL(req.url, "http://fixture");
            const identity = { "x-mosaic-deployment-identity": fixture.applicationSource.identity };
            if (url.pathname === "/.well-known/mosaic-manifest") {
                res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", ...identity });
                return res.end(JSON.stringify({
                    manifestVersion: 2, appKey: "delivery-fixture", name: "Delivery Fixture", healthPath: "/healthz",
                    install: { required: false },
                    entries: fixture.applicationSource.entries,
                }));
            }
            const route = fixture.applicationSource.routes.find(item => item.test(url.pathname));
            if (route) {
                const running = [...coolify.applications.values()].find(app => app.status === "running:healthy");
                const envs = running?.envs ?? {};
                res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", ...identity });
                return res.end(JSON.stringify({ app: "delivery-fixture", version: fixture.commitSha,
                    path: url.pathname, ...fixture.applicationSource.business,
                    config: envs.FIXTURE_CONFIG ?? null, secretOk: Boolean(envs.FIXTURE_SECRET) }));
            }
            res.writeHead(404, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "not found" }));
        } catch {
            res.writeHead(500).end();
        }
    });

    const origins = {
        forge: listen(forgeServer), coolify: listen(coolifyServer), application: listen(applicationServer),
    };
    void origins.application.then(origin => { fixture.applicationOrigin = origin; });
    return {
        forgeOrigin: origins.forge,
        coolifyOrigin: origins.coolify,
        applicationOrigin: origins.application,
        repository, coolify, fixture, coolifyToken, forgeToken,
        /** Advance the synthetic repository; the returned SHA is the one Core must confirm. */
        commit(manifestYaml, { business, routes, entries } = {}) {
            fixture.manifestYaml = manifestYaml;
            // Git object ids are 40 hex characters; the platform contract requires the full SHA.
            const commitSha = sha(`${repository.commits.size}:${manifestYaml}`).slice(0, 40);
            repository.commits.set(commitSha, { manifestYaml });
            fixture.commitSha = commitSha;
            if (business) fixture.applicationSource.business = business;
            if (routes) fixture.applicationSource.routes = routes;
            if (entries) fixture.applicationSource.entries = entries;
            return commitSha;
        },
        /** Arm the next supplier deploy to fail, matching a broken build in the isolated fixture. */
        breakNextBuild() { fixture.pendingBuild = "failure"; },
        attachIdentity(identity) { fixture.applicationSource.identity = identity; },
        async close() {
            await Promise.all([forgeServer, coolifyServer, applicationServer]
                .map(server => new Promise(resolve => server.close(resolve))));
        },
    };
}

/** Reserve a loopback port without racing other listeners. */
export async function reservePort() {
    const socket = createSocket().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const { port } = socket.address();
    socket.close();
    await once(socket, "close");
    return port;
}

export function syntheticSecret() {
    return randomBytes(24).toString("base64url");
}

export async function waitFor(check, { timeoutMs = 60_000, label = "condition" } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const value = await check();
        if (value) return value;
        await delay(250);
    }
    throw new Error(`Timed out waiting for ${label}`);
}
