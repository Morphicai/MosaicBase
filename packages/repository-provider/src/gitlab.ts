import { DeployKey, ProviderConnection, ProviderNamespace, Repository, RepositoryProvider, RepositoryProviderError } from "./contracts";
import { bool, contentBytes, fileSegments, id, inputId, inputPage, inputSha, mapPage, object, PAGE_SIZE, ProviderHttp, repositoryName, responseSha, string } from "./transport";

function namespace(value: unknown): ProviderNamespace {
    const group = object(value);
    return { id: id(group.id), path: string(group.full_path) };
}
function repository(value: unknown): Repository {
    const r = object(value);
    const visibility = r.visibility;
    if (visibility !== "private" && visibility !== "internal" && visibility !== "public")
        throw new RepositoryProviderError("INVALID_RESPONSE");
    return { id: id(r.id), namespace: namespace(r.namespace), name: string(r.name), path: string(r.path_with_namespace),
        description: string(r.description ?? ""), visibility, sshUrl: string(r.ssh_url_to_repo), webUrl: string(r.web_url),
        defaultBranch: r.empty_repo === true ? null : string(r.default_branch ?? "") || null, archived: bool(r.archived) };
}
function deployKey(value: unknown): DeployKey {
    const k = object(value);
    return { id: id(k.id), title: string(k.title), publicKey: string(k.key), readOnly: !bool(k.can_push) };
}
function createConflict(_status: number, value: unknown): boolean {
    if (!value || typeof value !== "object") return false;
    const { message } = value as { message?: unknown };
    if (typeof message === "string") return /(?:project|repository|path|name).*(?:already exists?|already been taken)/i.test(message);
    if (!message || typeof message !== "object") return false;
    return ["name", "path", "path_with_namespace"].some(key => {
        const reasons = (message as Record<string, unknown>)[key];
        return Array.isArray(reasons) && reasons.some(reason => typeof reason === "string" && /already (?:exists?|been taken)/i.test(reason));
    });
}
const pageQuery = (page: number) => ({ page: inputPage(page), per_page: PAGE_SIZE });
const projectPath = (idValue: string) => `/projects/${inputId(idValue)}`;

export class GitLabRepositoryProvider implements RepositoryProvider {
    private readonly http: ProviderHttp;
    constructor(private readonly connection: ProviderConnection) { this.http = new ProviderHttp("gitlab", connection); }

    async inspectConnection() {
        const user = object((await this.http.call("/user")).body);
        return { id: id(user.id), username: string(user.username) };
    }

    async getNamespace(ref: { id: string } | { path: string }) {
        const group = "id" in ref ? inputId(ref.id) : fileSegments(ref.path).join("%2F");
        const ns = namespace((await this.http.call(`/groups/${group}`)).body);
        if ("id" in ref && ns.id !== ref.id) throw new RepositoryProviderError("INVALID_RESPONSE");
        return ns;
    }

    async listRepositories(namespaceId: string, page = 1) {
        const nsId = inputId(namespaceId);
        const result = await this.http.call(`/groups/${nsId}/projects`, { query: {
            ...pageQuery(page), with_shared: false, include_subgroups: false,
        } });
        const listed = mapPage(result, page, repository);
        return { ...listed, items: listed.items.filter(item => item.namespace.id === nsId) };
    }

    async getRepository(repositoryId: string) {
        const r = repository((await this.http.call(projectPath(repositoryId))).body);
        if (r.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        this.connection.assertRepositoryScope?.(r);
        return r;
    }

    async createRepository(input: { namespaceId: string; name: string; description?: string }) {
        const namespaceId = inputId(input.namespaceId);
        const name = repositoryName(input.name);
        const r = repository((await this.http.call("/projects", { method: "POST", body: {
            namespace_id: namespaceId, name, path: name, description: input.description ?? "", visibility: "private", initialize_with_readme: false,
        }, conflict: createConflict })).body);
        if (r.namespace.id !== namespaceId || r.visibility !== "private") throw new RepositoryProviderError("INVALID_RESPONSE");
        return r;
    }

    async updateDescription(repositoryId: string, description: string) {
        const r = repository((await this.http.call(projectPath(repositoryId), { method: "PUT", body: { description } })).body);
        if (r.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        return r;
    }

    async listBranches(repositoryId: string, page = 1) {
        return mapPage(await this.http.call(`${projectPath(repositoryId)}/repository/branches`, { query: pageQuery(page) }), page, value => {
            const branch = object(value);
            return { name: string(branch.name), sha: responseSha(object(branch.commit).id) };
        });
    }

    async listCommits(repositoryId: string, branch: string, page = 1) {
        return mapPage(await this.http.call(`${projectPath(repositoryId)}/repository/commits`, { query: { ...pageQuery(page), ref_name: branch } }), page, value => {
            const commit = object(value);
            return { sha: responseSha(commit.id), title: string(commit.title) };
        });
    }

    async readFileAtCommit(repositoryId: string, commitSha: string, filePath: string) {
        const file = fileSegments(filePath).join("%2F");
        const ref = inputSha(commitSha);
        const f = object((await this.http.call(`${projectPath(repositoryId)}/repository/files/${file}`, { query: { ref } })).body);
        if (f.file_path !== filePath || responseSha(f.commit_id) !== commitSha) throw new RepositoryProviderError("INVALID_RESPONSE");
        return { path: filePath, commitSha, content: contentBytes(f.content, f.encoding) };
    }

    async listDeployKeys(repositoryId: string, page = 1) {
        return mapPage(await this.http.call(`${projectPath(repositoryId)}/deploy_keys`, { query: pageQuery(page) }), page, deployKey);
    }

    async getDeployKey(repositoryId: string, keyId: string) {
        const key = deployKey((await this.http.call(`${projectPath(repositoryId)}/deploy_keys/${inputId(keyId)}`)).body);
        if (key.id !== keyId) throw new RepositoryProviderError("INVALID_RESPONSE");
        return key;
    }

    async addReadOnlyDeployKey(repositoryId: string, input: { title: string; publicKey: string }) {
        const result = await this.http.call(`${projectPath(repositoryId)}/deploy_keys`, { method: "POST",
            body: { title: input.title, key: input.publicKey, can_push: false } });
        const key = deployKey(result.body);
        if (!key.readOnly) throw new RepositoryProviderError("INVALID_RESPONSE");
        return key;
    }

    async removeDeployKey(repositoryId: string, keyId: string) {
        await this.http.call(`${projectPath(repositoryId)}/deploy_keys/${inputId(keyId)}`, { method: "DELETE" });
    }
}
