import { DeployKey, ProviderConnection, ProviderNamespace, Repository, RepositoryProvider, RepositoryProviderError } from "./contracts";
import { bool, contentBytes, fileSegments, id, inputId, inputPage, inputSha, mapPage, object, PAGE_SIZE, ProviderHttp, repositoryName, responseSha, segment, string } from "./transport";

function namespace(value: unknown): ProviderNamespace {
    const org = object(value);
    return { id: id(org.id), path: string(org.name || org.username) };
}

function repository(value: unknown): Repository {
    const r = object(value);
    const owner = object(r.owner);
    const ns = { id: id(owner.id), path: string(owner.login) };
    const name = string(r.name);
    if (r.full_name !== `${ns.path}/${name}`) throw new RepositoryProviderError("INVALID_RESPONSE");
    return { id: id(r.id), namespace: ns, name, path: string(r.full_name), description: string(r.description ?? ""),
        visibility: r.internal === true ? "internal" : bool(r.private) ? "private" : "public",
        sshUrl: string(r.ssh_url), webUrl: string(r.html_url), defaultBranch: r.empty === true ? null : string(r.default_branch ?? "") || null,
        archived: bool(r.archived) };
}

function deployKey(value: unknown): DeployKey {
    const k = object(value);
    return { id: id(k.id), title: string(k.title), publicKey: string(k.key), readOnly: bool(k.read_only) };
}

const pageQuery = (page: number) => ({ page: inputPage(page), limit: PAGE_SIZE });

export class GiteaRepositoryProvider implements RepositoryProvider {
    private readonly http: ProviderHttp;
    constructor(private readonly connection: ProviderConnection) { this.http = new ProviderHttp("gitea", connection); }

    async inspectConnection() {
        const u = object((await this.http.call("/user")).body);
        return { id: id(u.id), username: string(u.login) };
    }

    async getNamespace(ref: { id: string } | { path: string }) {
        if ("path" in ref) return namespace((await this.http.call(`/orgs/${segment(ref.path)}`)).body);
        const orgId = inputId(ref.id);
        for (let page = 1; page <= 100; page++) {
            const listed = mapPage(await this.http.call("/user/orgs", { query: pageQuery(page) }), page, namespace);
            const match = listed.items.find(item => item.id === orgId);
            if (match) return match;
            if (!listed.nextPage) throw new RepositoryProviderError("NOT_ACCESSIBLE");
        }
        throw new RepositoryProviderError("REMOTE_REJECTED");
    }

    async listRepositories(namespaceId: string, page = 1) {
        const query = pageQuery(page);
        const ns = await this.getNamespace({ id: namespaceId });
        const listed = mapPage(await this.http.call(`/orgs/${segment(ns.path)}/repos`, { query }), page, repository);
        return { ...listed, items: listed.items.filter(item => item.namespace.id === ns.id) };
    }

    async getRepository(repositoryId: string) {
        const r = repository((await this.http.call(`/repositories/${inputId(repositoryId)}`)).body);
        if (r.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        this.connection.assertRepositoryScope?.(r);
        return r;
    }

    async createRepository(input: { namespaceId: string; name: string; description?: string }) {
        const name = repositoryName(input.name);
        const ns = await this.getNamespace({ id: input.namespaceId });
        const result = await this.http.call(`/orgs/${segment(ns.path)}/repos`, { method: "POST",
            body: { name, description: input.description ?? "", private: true, auto_init: false },
            conflict: (_status, body) => !!body && typeof body === "object" &&
                /repository .*already exist|repository already exist/i.test(String((body as { message?: unknown }).message ?? "")) });
        const r = repository(result.body);
        if (r.namespace.id !== ns.id || r.visibility !== "private") throw new RepositoryProviderError("INVALID_RESPONSE");
        return r;
    }

    async updateDescription(repositoryId: string, description: string) {
        const path = await this.repositoryPath(repositoryId);
        const r = repository((await this.http.call(path, { method: "PATCH", body: { description } })).body);
        if (r.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        return r;
    }

    async listBranches(repositoryId: string, page = 1) {
        const path = await this.repositoryPath(repositoryId);
        const result = await this.http.call(`${path}/branches`, { query: pageQuery(page) });
        // Gitea 1.22 serializes the empty branch slice as null during initial repository setup.
        return mapPage({ ...result, body: result.body === null ? [] : result.body }, page, value => {
            const branch = object(value);
            return { name: string(branch.name), sha: responseSha(object(branch.commit).id) };
        });
    }

    async listCommits(repositoryId: string, branch: string, page = 1) {
        const path = await this.repositoryPath(repositoryId);
        return mapPage(await this.http.call(`${path}/commits`, { query: { ...pageQuery(page), sha: branch } }), page, value => {
            const commit = object(value);
            return { sha: responseSha(commit.sha), title: string(object(commit.commit).message).split("\n", 1)[0] };
        });
    }

    async readFileAtCommit(repositoryId: string, commitSha: string, filePath: string) {
        const file = fileSegments(filePath).join("/");
        const ref = inputSha(commitSha);
        const path = await this.repositoryPath(repositoryId);
        const f = object((await this.http.call(`${path}/contents/${file}`, { query: { ref } })).body);
        if (f.type !== "file" || f.path !== filePath) throw new RepositoryProviderError("INVALID_RESPONSE");
        return { path: filePath, commitSha, content: contentBytes(f.content, f.encoding) };
    }

    async listDeployKeys(repositoryId: string, page = 1) {
        const path = await this.repositoryPath(repositoryId);
        return mapPage(await this.http.call(`${path}/keys`, { query: pageQuery(page) }), page, deployKey);
    }

    async getDeployKey(repositoryId: string, keyId: string) {
        const path = await this.repositoryPath(repositoryId);
        const key = deployKey((await this.http.call(`${path}/keys/${inputId(keyId)}`)).body);
        if (key.id !== keyId) throw new RepositoryProviderError("INVALID_RESPONSE");
        return key;
    }

    async addReadOnlyDeployKey(repositoryId: string, input: { title: string; publicKey: string }) {
        const path = await this.repositoryPath(repositoryId);
        const result = await this.http.call(`${path}/keys`, { method: "POST",
            body: { title: input.title, key: input.publicKey, read_only: true },
            conflict: (_status, body) => !!body && typeof body === "object" &&
                /already (?:exists|been added|in use)|has been used|same name/i.test(String((body as { message?: unknown }).message ?? "")) });
        const key = deployKey(result.body);
        if (!key.readOnly) throw new RepositoryProviderError("INVALID_RESPONSE");
        return key;
    }

    async removeDeployKey(repositoryId: string, keyId: string) {
        const path = await this.repositoryPath(repositoryId);
        await this.http.call(`${path}/keys/${inputId(keyId)}`, { method: "DELETE" });
    }

    private async repositoryPath(repositoryId: string) {
        const r = await this.getRepository(repositoryId);
        return `/repos/${segment(r.namespace.path)}/${segment(r.name)}`;
    }
}
