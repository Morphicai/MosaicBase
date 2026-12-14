import { DeployKey, ProviderConnection, ProviderIdentity, ProviderNamespace, Repository, RepositoryProvider, RepositoryProviderError } from "./contracts";
import { array, bool, contentBytes, fileSegments, id, inputId, inputPage, inputSha, mapPage, object, PAGE_SIZE, ProviderHttp, repositoryName, responseSha, segment, string } from "./transport";

function account(value: unknown): ProviderNamespace & { type: string } {
    const owner = object(value);
    return { id: id(owner.id), path: string(owner.login), type: string(owner.type), kind: "organization", parentId: null, depth: 0 };
}

function repository(value: unknown): Repository {
    const row = object(value);
    const owner = account(row.owner);
    const name = string(row.name);
    if (row.full_name !== `${owner.path}/${name}`) throw new RepositoryProviderError("INVALID_RESPONSE");
    return { id: id(row.id), namespace: { id: owner.id, path: owner.path, kind: "organization", parentId: null, depth: 0 }, name, path: string(row.full_name),
        description: string(row.description ?? ""), visibility: row.visibility === "internal" ? "internal" : bool(row.private) ? "private" : "public",
        sshUrl: string(row.ssh_url), webUrl: string(row.html_url), defaultBranch: string(row.default_branch ?? "") || null,
        archived: bool(row.archived) };
}

function deployKey(value: unknown): DeployKey {
    const row = object(value);
    return { id: id(row.id), title: string(row.title), publicKey: string(row.key), readOnly: bool(row.read_only) };
}

const pageQuery = (page: number) => ({ page: inputPage(page), per_page: PAGE_SIZE });

export class GitHubRepositoryProvider implements RepositoryProvider {
    private readonly http: ProviderHttp;
    constructor(private readonly connection: ProviderConnection) { this.http = new ProviderHttp("github", connection); }

    private async installation() {
        const credential = await this.connection.credential().catch((error: unknown) => {
            if (error instanceof RepositoryProviderError) throw error;
            throw new RepositoryProviderError("AUTHENTICATION_FAILED");
        });
        if (credential?.kind !== "github-app") throw new RepositoryProviderError("AUTHENTICATION_FAILED");
        const installationId = inputId(credential.installationId);
        const result = await this.http.call("/installation/repositories", { query: { per_page: 1 } });
        const repositories = array(object(result.body).repositories);
        if (!repositories.length) throw new RepositoryProviderError("NOT_ACCESSIBLE");
        const owner = account(object(repositories[0]).owner);
        if (owner.type !== "Organization") throw new RepositoryProviderError("FORBIDDEN");
        return { id: installationId, owner };
    }

    /** GitHub onboarding uses a fixed API version; the served version is negotiated per installation. */
    async negotiateVersion() {
        return { version: "github.com", apiVersion: "2022-11-28" };
    }

    async inspectConnection(): Promise<ProviderIdentity> {
        const installation = await this.installation();
        return { id: installation.id, username: installation.owner.path };
    }

    private async namespace(): Promise<ProviderNamespace> {
        const installation = await this.installation();
        return { id: installation.owner.id, path: installation.owner.path, kind: installation.owner.kind,
            parentId: installation.owner.parentId, depth: installation.owner.depth };
    }

    async getNamespace(ref: { id: string } | { path: string }): Promise<ProviderNamespace> {
        const namespace = await this.namespace();
        if ("id" in ref ? namespace.id !== inputId(ref.id) : namespace.path.toLowerCase() !== ref.path.toLowerCase())
            throw new RepositoryProviderError("NOT_ACCESSIBLE");
        return namespace;
    }

    async listRepositories(namespaceId: string, page = 1) {
        const namespace = await this.getNamespace({ id: namespaceId });
        const result = await this.http.call("/installation/repositories", { query: pageQuery(page) });
        const listed = mapPage({ ...result, body: object(result.body).repositories }, page, repository);
        return { ...listed, items: listed.items.filter(item => item.namespace.id === namespace.id) };
    }

    async getRepository(repositoryId: string) {
        const result = repository((await this.http.call(`/repositories/${inputId(repositoryId)}`)).body);
        if (result.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        await this.connection.assertRepositoryScope?.(result);
        return result;
    }

    async createRepository(input: { namespaceId: string; name: string; description?: string }) {
        const namespace = await this.getNamespace({ id: input.namespaceId });
        const result = await this.http.call(`/orgs/${segment(namespace.path)}/repos`, { method: "POST",
            body: { name: repositoryName(input.name), description: input.description ?? "", private: true, auto_init: false },
            conflict: (_status, body) => !!body && typeof body === "object" && /already exists/i.test(JSON.stringify(body)) });
        const created = repository(result.body);
        if (created.namespace.id !== namespace.id || created.visibility !== "private") throw new RepositoryProviderError("INVALID_RESPONSE");
        return created;
    }

    async updateDescription(repositoryId: string, description: string) {
        const path = await this.repositoryPath(repositoryId);
        const result = repository((await this.http.call(path, { method: "PATCH", body: { description } })).body);
        if (result.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        return result;
    }

    async listBranches(repositoryId: string, page = 1) {
        const path = await this.repositoryPath(repositoryId);
        return mapPage(await this.http.call(`${path}/branches`, { query: pageQuery(page) }), page, value => {
            const branch = object(value);
            return { name: string(branch.name), sha: responseSha(object(branch.commit).sha) };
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
        const path = await this.repositoryPath(repositoryId);
        const ref = inputSha(commitSha);
        const file = object((await this.http.call(`${path}/contents/${fileSegments(filePath).join("/")}`, { query: { ref } })).body);
        if (file.type !== "file" || file.path !== filePath) throw new RepositoryProviderError("INVALID_RESPONSE");
        return { path: filePath, commitSha, content: contentBytes(file.content, file.encoding) };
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
            conflict: (_status, body) => !!body && typeof body === "object" && /key is already in use|already exists/i.test(JSON.stringify(body)) });
        const key = deployKey(result.body);
        if (!key.readOnly) throw new RepositoryProviderError("INVALID_RESPONSE");
        return key;
    }

    async removeDeployKey(repositoryId: string, keyId: string) {
        const path = await this.repositoryPath(repositoryId);
        await this.http.call(`${path}/keys/${inputId(keyId)}`, { method: "DELETE" });
    }

    private async repositoryPath(repositoryId: string) {
        const result = await this.getRepository(repositoryId);
        return `/repos/${segment(result.namespace.path)}/${segment(result.name)}`;
    }
}
