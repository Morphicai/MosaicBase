const assert = require("node:assert/strict");
const test = require("node:test");
const { createRepositoryProvider, canonicalRepositoryBaseUrl, RepositoryProviderError } = require("../dist");

const sha = "d".repeat(40);
const publicKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFixtureOnly repo-check";
const payload = Buffer.from("name: demo\n").toString("base64");
const json = (data, status = 200, headers) => Response.json(data, { status, headers });
const errorCode = (code) => (err) => err instanceof RepositoryProviderError && err.code === code;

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

    test(`${kind}: identity, namespace discovery, exact scope and pagination`, async () => {
        const provider = repo((path, method, _data, query) => {
            assert.equal(method, "GET");
            if (path === "/user") return json({ id: 11, [gitlab ? "username" : "login"]: "bot" });
            if (path === (gitlab ? "/groups/org%2Fchild" : "/orgs/org")) return json(namespace);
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
        assert.deepEqual(await provider.getNamespace({ path: groupPath }), { id: "3", path: groupPath });
        const listed = await provider.listRepositories("3");
        assert.deepEqual(listed.items.map((item) => [item.id, item.path]), [["5", `${groupPath}/demo`]]);
        assert.equal(listed.nextPage, 2);
    });

    test(`${kind}: empty private create, explicit name conflict, ID lookup and description update`, async () => {
        let created = false;
        const provider = repo((path, method, body) => {
            if (path === "/user/orgs") return json([namespace]);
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
