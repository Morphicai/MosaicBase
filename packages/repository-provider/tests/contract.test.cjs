const assert = require("node:assert/strict");
const test = require("node:test");
const { createRepositoryProvider, canonicalRepositoryBaseUrl, RepositoryProviderError,
    REPOSITORY_ONBOARDING_DESCRIPTORS, assertRepositoryOnboardingSelection, retryAfterSeconds } = require("../dist");

const sha = "d".repeat(40);
const publicKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFixtureOnly repo-check";
const payload = Buffer.from("name: demo\n").toString("base64");
const json = (data, status = 200, headers) => Response.json(data, { status, headers });
const errorCode = (code) => (err) => err instanceof RepositoryProviderError && err.code === code;

test("Retry-After accepts only bounded delays and valid HTTP dates", () => {
    const now = Date.UTC(2026, 11, 11, 0, 0, 0);
    assert.equal(retryAfterSeconds("9999", now), 300);
    assert.equal(retryAfterSeconds("Fri, 11 Dec 2026 00:00:30 GMT", now), 30);
    assert.equal(retryAfterSeconds("Thu, 10 Dec 2026 23:59:30 GMT", now), 1);
    for (const invalid of ["retry-header-canary", "Thu, 11 Dec 2026 00:00:30 GMT", "1.5", Infinity])
        assert.equal(retryAfterSeconds(invalid, now), undefined);
});

test("onboarding descriptors are closed, provider-neutral and reject secret fields", () => {
    assert.deepEqual(REPOSITORY_ONBOARDING_DESCRIPTORS.map(row => [row.kind, row.strategy]), [
        ["github", "github-app-manifest"], ["gitea", "access-token"], ["gitlab", "access-token"],
    ]);
    for (const descriptor of REPOSITORY_ONBOARDING_DESCRIPTORS) {
        assert.equal(descriptor.optionsSchema.additionalProperties, false);
        assert.ok(Array.isArray(descriptor.skippedStages));
        assert.equal(descriptor.capabilities.readOnlyDeployKeys, true);
    }
    const selection = { provider: "gitlab", strategy: "access-token", options: { name: "gitlab-main", baseUrl: "https://gitlab.invalid", operatorIds: [] } };
    assert.doesNotThrow(() => assertRepositoryOnboardingSelection(selection));
    assert.throws(() => assertRepositoryOnboardingSelection({ ...selection, options: { ...selection.options, token: "canary" } }), /SETUP_INPUT_INVALID/);
    assert.throws(() => assertRepositoryOnboardingSelection({ ...selection, strategy: "github-app-manifest" }), /SETUP_CAPABILITY_UNSUPPORTED/);
});

test("GitLab project writes await the current scope guard and require namespace evidence", async () => {
    const routes = [];
    let namespace = { id: 3, kind: "group", full_path: "org/child", parent_id: 2 };
    const provider = createRepositoryProvider("gitlab", {
        baseUrl: "https://forge.invalid",
        credential: async () => ({ kind: "access-token", token: "fixture-token" }),
        assertRepositoryScope: async repo => {
            await Promise.resolve();
            if (repo.namespace.path !== "org/allowed") throw new RepositoryProviderError("NOT_ACCESSIBLE");
        },
        fetch: async (url, request) => {
            routes.push([request.method, url.pathname]);
            return json({ id: 5, name: "demo", namespace, path_with_namespace: namespace.full_path + "/demo",
                ssh_url_to_repo: "git@forge.invalid:org/child/demo.git", web_url: "https://forge.invalid/org/child/demo",
                visibility: "private", archived: false, default_branch: "main" });
        },
    });
    await assert.rejects(provider.updateDescription("5", "fixture"), errorCode("NOT_ACCESSIBLE"));
    await assert.rejects(provider.removeDeployKey("5", "7"), errorCode("NOT_ACCESSIBLE"));
    namespace = { id: 3, kind: "group", full_path: "org/allowed" };
    await assert.rejects(provider.addReadOnlyDeployKey("5", { title: "fixture", publicKey }), errorCode("INVALID_RESPONSE"));
    assert.deepEqual(routes, Array(3).fill(["GET", "/api/v4/projects/5"]));
});

for (const kind of ["gitea", "gitlab"]) {
    const gitlab = kind === "gitlab";
    const groupPath = gitlab ? "org/child" : "org";
    const api = gitlab ? "/forge/api/v4" : "/forge/api/v1";
    const namespace = gitlab ? { id: 3, full_path: groupPath } : { id: 3, name: groupPath };
    const groupListing = gitlab ? "/groups/3/projects" : "/orgs/org/repos";
    const repositoryLookup = gitlab ? "/projects/5" : "/repositories/5";
    const repositoryOperations = gitlab ? "/projects/5" : "/repos/org/demo";
    const fileEndpoint = gitlab ? "/repository/files/nested%2Fmosaic.app.yaml" : "/contents/nested/mosaic.app.yaml";
    const keys = gitlab ? "/deploy_keys" : "/keys";
    const row = (fields = {}) => gitlab ? {
        id: 5, name: "demo", namespace, path_with_namespace: `${groupPath}/demo`, ssh_url_to_repo: "git@forge.invalid:org/demo.git",
        web_url: "https://forge.invalid/org/demo", visibility: "private", archived: false, default_branch: "main", ...fields,
    } : {
        id: 5, name: "demo", owner: { id: 3, login: "org" }, full_name: "org/demo", ssh_url: "git@forge.invalid:org/demo.git",
        html_url: "https://forge.invalid/org/demo", private: true, archived: false, default_branch: "main", ...fields,
    };
    const keyRow = (readOnly = true) => ({ id: 7, title: "mosaic", key: publicKey, [gitlab ? "can_push" : "read_only"]: gitlab ? !readOnly : readOnly });
    const repo = (fake) => createRepositoryProvider(kind, {
        baseUrl: "https://forge.invalid/forge/", credential: async () => ({ kind: "access-token", token: "fixture-token" }),
        fetch: (url, init) => {
            assert.equal(url.origin, "https://forge.invalid");
            assert.ok(url.pathname.startsWith(api + "/"), url.pathname);
            assert.equal(init.redirect, "error");
            assert.equal(init.headers[gitlab ? "private-token" : "authorization"], gitlab ? "fixture-token" : "token fixture-token");
            try { return fake(url.pathname.slice(api.length), init.method, init.body && JSON.parse(init.body), url.searchParams); }
            catch (e) { process.stderr.write(`${e.stack}\n`); throw e; }
        },
    });

    test(`${kind}: projects rate limits without retrying or exposing the response`, async () => {
        let requests = 0;
        const provider = repo(() => {
            requests++;
            return json({ detail: "upstream-body-canary" }, 429, { "retry-after": "999" });
        });
        await assert.rejects(provider.inspectConnection(), error => {
            assert.equal(error.code, "RATE_LIMITED");
            assert.equal(error.retryAfter, 300);
            assert.doesNotMatch(JSON.stringify(error), /upstream-body-canary/);
            return true;
        });
        assert.equal(requests, 1);
    });

    test(`${kind}: identity, namespace discovery, exact scope and pagination`, async () => {
        const provider = repo((path, method, _data, query) => {
            assert.equal(method, "GET");
            if (path === "/user") return json({ id: 11, [gitlab ? "username" : "login"]: "bot" });
            if (path === (gitlab ? "/groups/org%2Fchild" : "/orgs/org")) return json(namespace);
            // listRepositories re-resolves the namespace by ID before dispatching, so the ID form is also served.
            if (gitlab && path === "/groups/3") return json(namespace);
            if (path === "/user/orgs") return json([namespace]);
            assert.equal(path, groupListing);
            assert.equal(query.get("page"), "1");
            if (gitlab) {
                assert.equal(query.get("with_shared"), "false");
                assert.equal(query.get("include_subgroups"), "false");
            }
            const outOfScope = gitlab ? row({ namespace: { id: 18, full_path: "org/elsewhere" } })
                : row({ owner: { id: 18, login: "elsewhere" }, full_name: "elsewhere/demo" });
            return json([row(), outOfScope], 200, { link: '<https://elsewhere.invalid/?page=2>; rel="next"' });
        });
        assert.deepEqual(await provider.inspectConnection(), { id: "11", username: "bot" });
        assert.deepEqual(await provider.getNamespace({ path: groupPath }), { id: "3", path: groupPath,
            kind: gitlab && groupPath.includes("/") ? "subgroup" : gitlab ? "group" : "organization", parentId: null,
            depth: gitlab ? groupPath.split("/").length - 1 : 0 });
        const listed = await provider.listRepositories("3");
        assert.deepEqual(listed.items.map((item) => [item.id, item.path]), [["5", `${groupPath}/demo`]]);
        assert.equal(listed.nextPage, 2);
    });

    test(`${kind}: empty private create, explicit name conflict, ID lookup and description update`, async () => {
        let created = false;
        const provider = repo((path, method, body) => {
            if (path === "/user/orgs") return json([namespace]);
            if (!gitlab && path === "/user") return json({ id: 11, login: "bot" });
            if (method === "GET" && path === repositoryLookup) return json(row());
            if (method === "POST") {
                assert.equal(path, gitlab ? "/projects" : groupListing);
                assert.equal(body.name, "demo");
                if (gitlab) assert.deepEqual(body, { namespace_id: "3", name: "demo", path: "demo", description: "", visibility: "private", initialize_with_readme: false });
                else assert.deepEqual(body, { name: "demo", description: "", private: true, auto_init: false });
                if (created) return gitlab ? json({ message: { path: ["has already been taken"] } }, 400)
                    : json({ message: "The repository with the same name already exists" }, 409);
                created = true;
                return json(row({ [gitlab ? "empty_repo" : "empty"]: true }), 201);
            }
            assert.equal(path, repositoryOperations);
            assert.equal(method, gitlab ? "PUT" : "PATCH");
            assert.deepEqual(body, { description: "current description" });
            return json(row(body));
        });
        const newRepo = await provider.createRepository({ namespaceId: "3", name: "demo" });
        assert.equal(newRepo.visibility, "private");
        assert.equal(newRepo.defaultBranch, null);
        await assert.rejects(provider.createRepository({ namespaceId: "3", name: "demo" }), errorCode("CONFLICT"));
        assert.equal((await provider.getRepository("5")).id, newRepo.id);
        assert.equal((await provider.updateDescription("5", "current description")).description, "current description");
    });

    test(`${kind}: branch and commit reads pass a SHA without falling back to a branch`, async () => {
        let branchesReady = gitlab;
        const provider = repo((path, _method, _body, query) => {
            if (!gitlab && path === "/user") return json({ id: 11, login: "bot" });
            if (path === repositoryLookup) return json(row());
            if (path.endsWith("/branches")) return branchesReady ? json([{ name: "main", commit: { id: sha } }]) : json(null);
            if (path.endsWith("/commits")) {
                assert.equal(query.get(gitlab ? "ref_name" : "sha"), "main");
                return json(gitlab ? [{ id: sha, title: "First commit" }] : [{ sha, commit: { message: "First commit\nBody" } }]);
            }
            assert.equal(path, repositoryOperations + fileEndpoint);
            assert.equal(query.get("ref"), sha);
            const encoding = { content: payload, encoding: "base64" };
            return json(gitlab ? { ...encoding, file_path: "nested/mosaic.app.yaml", commit_id: sha }
                : { ...encoding, type: "file", path: "nested/mosaic.app.yaml" });
        });
        if (!gitlab) {
            assert.deepEqual(await provider.listBranches("5"), { items: [], nextPage: null });
            branchesReady = true;
        }
        assert.deepEqual((await provider.listBranches("5")).items, [{ name: "main", sha }]);
        assert.deepEqual((await provider.listCommits("5", "main")).items, [{ sha, title: "First commit" }]);
        const file = await provider.readFileAtCommit("5", sha, "nested/mosaic.app.yaml");
        assert.equal(file.commitSha, sha);
        assert.equal(Buffer.from(file.content).toString(), "name: demo\n");
        await assert.rejects(provider.readFileAtCommit("5", "main", "mosaic.app.yaml"), errorCode("INVALID_INPUT"));
        await assert.rejects(provider.readFileAtCommit("5", sha, "../README"), errorCode("INVALID_INPUT"));
    });

    test(`${kind}: key create, explicit read-only verification, and revoke by ID`, async () => {
        let installed = false;
        let readonly = true;
        const provider = repo((path, method, body) => {
            if (!gitlab && path === "/user") return json({ id: 11, login: "bot" });
            if (path === repositoryLookup) return json(row());
            if (path === repositoryOperations + keys) {
                if (method === "POST") {
                    assert.deepEqual(body, { title: "mosaic", key: publicKey, [gitlab ? "can_push" : "read_only"]: !gitlab });
                    installed = true;
                    return json(keyRow(readonly), 201);
                }
                return json(installed ? [keyRow(readonly)] : []);
            }
            assert.equal(path, repositoryOperations + keys + "/7");
            if (method === "DELETE") {
                installed = false;
                return new Response(null, { status: 204 });
            }
            return installed ? json(keyRow(readonly)) : json({ message: "hidden upstream context" }, 404);
        });
        const added = await provider.addReadOnlyDeployKey("5", { title: "mosaic", publicKey });
        assert.deepEqual(added, { id: "7", title: "mosaic", publicKey, readOnly: true });
        assert.deepEqual(await provider.getDeployKey("5", "7"), added);
        await provider.removeDeployKey("5", "7");
        await assert.rejects(provider.getDeployKey("5", "7"), errorCode("NOT_ACCESSIBLE"));
        assert.deepEqual((await provider.listDeployKeys("5")).items, []);
        readonly = false;
        await assert.rejects(provider.addReadOnlyDeployKey("5", { title: "mosaic", publicKey }), errorCode("INVALID_RESPONSE"));
    });
}

test("sanitizes credentials and supplier failures, and normalizes instance base URLs", async () => {
    assert.equal(canonicalRepositoryBaseUrl("https://GIT.invalid:443/forge//"), "https://git.invalid/forge");
    assert.throws(() => canonicalRepositoryBaseUrl("https://user:pwd@forge.invalid/"), errorCode("INVALID_INPUT"));
    const make = (fetch, credential) => createRepositoryProvider("gitlab", { baseUrl: "https://forge.invalid", fetch,
        credential: credential ?? (async () => ({ kind: "oauth", token: "secret-for-fixture" })) });
    const denied = make((_url, opts) => {
        assert.equal(opts.headers.authorization, "Bearer secret-for-fixture");
        return json({ message: "secret-for-fixture" }, 403);
    });
    await assert.rejects(denied.inspectConnection(), (error) => errorCode("FORBIDDEN")(error) && !JSON.stringify(error).includes("secret-for-fixture"));
    await assert.rejects(make(() => { throw new Error("private transport body"); }).inspectConnection(), errorCode("REMOTE_UNAVAILABLE"));
    await assert.rejects(make(() => json({ id: 1, username: "x" }), async () => { throw new Error("private secret reference"); }).inspectConnection(), errorCode("AUTHENTICATION_FAILED"));
    await assert.rejects(make(() => new Response("x", { status: 200 })).inspectConnection(), errorCode("INVALID_RESPONSE"));
});

test("credential acquisition keeps a definitive supplier verdict", async () => {
  // Flattening every credential failure to AUTHENTICATION_FAILED hid rate limits and suspended installations.
  for (const kind of ["gitea", "gitlab", "github"]) {
    const provider = createRepositoryProvider(kind, { baseUrl: "https://forge.invalid",
      fetch: async () => { throw new Error("must not be called"); },
      credential: async () => { throw new RepositoryProviderError("RATE_LIMITED", 429, 30); } });
    await assert.rejects(provider.inspectConnection(), error => errorCode("RATE_LIMITED")(error) && error.retryAfter === 30);
  }
});

test("gitea dispatches user and organization namespaces through their own legal endpoints", async () => {
    const calls = [];
    const personal = { id: 5, name: "demo", owner: { id: 21, login: "alice" },
        full_name: "alice/demo", ssh_url: "git@gitea.invalid:alice/demo.git", html_url: "https://gitea.invalid/alice/demo",
        private: true, archived: false, default_branch: "main" };
    const provider = createRepositoryProvider("gitea", {
        baseUrl: "https://gitea.invalid", credential: async () => ({ kind: "access-token", token: "fixture" }),
        fetch: async (url, init) => {
            const path = new URL(url).pathname.slice("/api/v1".length);
            calls.push(`${init.method} ${path}`);
            const json = (body, status = 200) => Response.json(body, { status });
            if (path === "/version") return json({ version: "1.22.1" });
            if (path === "/user") return json({ id: 21, login: "alice", type: "User" });
            if (path === "/user/orgs") return json([{ id: 31, name: "acme", username: "acme" }]);
            if (path === "/users/alice/repos") return json([personal]);
            if (path === "/repositories/5") return json(personal);
            if (path === "/repos/alice/demo" && init.method === "PATCH") return json({ ...personal, description: JSON.parse(init.body).description });
            if (path === "/orgs/acme") return json({ id: 31, name: "acme" });
            if (path === "/orgs/acme/repos") return json([{ id: 6, name: "core", owner: { id: 31, login: "acme", type: "Organization" },
                full_name: "acme/core", ssh_url: "git@gitea.invalid:acme/core.git", html_url: "https://gitea.invalid/acme/core",
                private: true, archived: false, default_branch: "main" }]);
            throw new Error(`unexpected gitea path ${path}`);
        },
    });
    assert.deepEqual(await provider.negotiateVersion(), { version: "1.22.1", apiVersion: "v1" });
    assert.deepEqual(await provider.getNamespace({ path: "alice", kind: "user" }),
        { id: "21", path: "alice", kind: "user", parentId: null, depth: 0 });
    assert.deepEqual(await provider.getNamespace({ path: "acme", kind: "organization" }),
        { id: "31", path: "acme", kind: "organization", parentId: null, depth: 0 });
    // A user namespace never falls back to the org endpoint.
    assert.deepEqual(calls.filter(call => call.includes("/users/")), []);
    assert.deepEqual(calls.filter(call => call.includes("/orgs/")), ["GET /orgs/acme"]);
    await assert.rejects(provider.getNamespace({ path: "alice", kind: "subgroup" }), errorCode("INVALID_INPUT"));
    assert.deepEqual((await provider.listRepositories("21", 1, { id: "21", kind: "user" })).items.map(item => [item.path, item.namespace.kind]),
        [["alice/demo", "user"]]);
    assert.ok(calls.includes("GET /users/alice/repos"));
    assert.equal((await provider.getRepository("5")).namespace.kind, "user");
    calls.length = 0;
    const updated = await provider.updateDescription("5", "current description");
    assert.equal(updated.description, "current description");
    // Identity is read once before the write; a successful PATCH is not followed by another identity request.
    assert.deepEqual(calls.filter(call => call.endsWith("/user")), ["GET /user"]);
    assert.deepEqual((await provider.listRepositories("31")).items.map(item => [item.path, item.namespace.kind]), [["acme/core", "organization"]]);
    assert.ok(calls.includes("GET /orgs/acme/repos"));
});

test("gitlab keeps user, group and subgroup dispatch separate and never resolves a user through /groups", async () => {
    const calls = [];
    const gitlabRow = (fields) => ({ id: 5, name: "demo", namespace: { id: 3, kind: "group", full_path: "org/child", parent_id: 1 },
        path_with_namespace: "org/child/demo", ssh_url_to_repo: "git@gitlab.invalid:org/child/demo.git",
        web_url: "https://gitlab.invalid/org/child/demo", visibility: "private", archived: false, default_branch: "main", ...fields });
    const provider = createRepositoryProvider("gitlab", {
        baseUrl: "https://gitlab.invalid", credential: async () => ({ kind: "access-token", token: "fixture" }),
        fetch: async (url, init) => {
            const path = new URL(url).pathname.slice("/api/v4".length);
            calls.push(`${init.method} ${path}${new URL(url).search}`);
            const json = (body, status = 200) => Response.json(body, { status });
            if (path === "/version") return json({ version: "17.4.2" });
            if (path === "/user") return json({ id: 42, username: "alice" });
            if (path === "/namespaces/52") return json({ id: 52, kind: "user", full_path: "alice" });
            if (path === "/namespaces") return json([{ id: 52, kind: "user", full_path: "alice" }]);
            if (path === "/users/alice/projects") return json([gitlabRow({ id: 9, namespace: { id: 52, kind: "user", full_path: "alice", parent_id: null },
                path_with_namespace: "alice/demo" })]);
            if (path === "/groups/3") return json({ id: 3, kind: "group", full_path: "org/child", parent_id: 1 });
            if (path === "/groups/3/projects") return json([gitlabRow()]);
            throw new Error(`unexpected gitlab path ${path}`);
        },
    });
    assert.deepEqual(await provider.negotiateVersion(), { version: "17.4.2", apiVersion: "v4" });
    assert.deepEqual(await provider.getNamespace({ id: "52", kind: "user" }),
        { id: "52", path: "alice", kind: "user", parentId: null, depth: 0 });
    assert.deepEqual(await provider.getNamespace({ path: "alice", kind: "user" }),
        { id: "52", path: "alice", kind: "user", parentId: null, depth: 0 });
    assert.deepEqual(await provider.getNamespace({ id: "3" }),
        { id: "3", path: "org/child", kind: "subgroup", parentId: "1", depth: 1 });
    assert.deepEqual(await provider.getNamespace({ id: "3", kind: "subgroup" }),
        { id: "3", path: "org/child", kind: "subgroup", parentId: "1", depth: 1 });
    await assert.rejects(provider.getNamespace({ id: "42", kind: "organization" }), errorCode("INVALID_INPUT"));
    // Reading a user namespace never touches the group endpoint.
    assert.deepEqual(calls.filter(call => call.startsWith("GET /groups") && !call.includes("/projects")), ["GET /groups/3", "GET /groups/3"]);
    const userRepos = await provider.listRepositories("52", 1, { id: "52", kind: "user" });
    assert.deepEqual(userRepos.items.map(item => [item.path, item.namespace.kind]), [["alice/demo", "user"]]);
    assert.ok(calls.some(call => call.includes("/users/alice/projects")), JSON.stringify(calls));
    const groupRepos = await provider.listRepositories("3", 1, { id: "3", kind: "subgroup" });
    assert.deepEqual(groupRepos.items.map(item => [item.path, item.namespace.kind]), [["org/child/demo", "subgroup"]]);
    assert.ok(calls.some(call => call.includes("include_subgroups=false")));
});
