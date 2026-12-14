import { DeployKey, ProviderConnection, ProviderNamespace, ProviderNamespaceRef, Repository, RepositoryProvider, RepositoryProviderError } from "./contracts";
import { bool, contentBytes, fileSegments, id, inputId, inputPage, inputSha, mapPage, object, PAGE_SIZE, ProviderHttp, repositoryName, responseSha, segment, string } from "./transport";

function namespace(value: unknown): ProviderNamespace {
    const group = object(value);
    const path = string(group.full_path ?? group.username ?? group.path);
    const depth = Math.max(0, path.split("/").filter(Boolean).length - 1);
    const declaredKind = group.kind === undefined ? undefined : string(group.kind);
    return { id: id(group.id), path, kind: depth && (!declaredKind || declaredKind === "group") ? "subgroup" : declaredKind ?? "group",
        parentId: group.parent_id === null || group.parent_id === undefined ? null : id(group.parent_id), depth };
}

function userNamespace(value: unknown): ProviderNamespace {
    const user = object(value);
    const path = string(user.username ?? user.path ?? user.full_path);
    return { id: id(user.id), path, kind: "user", parentId: null, depth: 0 };
}

/**
 * A GitLab project namespace carries `kind` (group or user) and `full_path`; the persisted
 * kind is authoritative for every later dispatch, so a same-named group never widens a user scope.
 */
function repository(value: unknown): Repository {
    const r = object(value);
    const owner = object(r.namespace);
    const ns = owner.kind === "user" ? userNamespace(owner) : namespace(owner);
    const visibility = r.visibility;
    if (visibility !== "private" && visibility !== "internal" && visibility !== "public")
        throw new RepositoryProviderError("INVALID_RESPONSE");
    return { id: id(r.id), namespace: ns, name: string(r.name), path: string(r.path_with_namespace),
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

    async negotiateVersion() {
        const version = string(object((await this.http.call("/version")).body).version);
        if (!/^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/.test(version)) throw new RepositoryProviderError("INVALID_RESPONSE");
        return { version, apiVersion: "v4" };
    }

    async getNamespace(ref: { id: string; kind?: string } | { path: string; kind?: string }) {
        if (ref.kind === "user") {
            // GitLab assigns independent IDs to users and their project namespaces.
            const account = await this.inspectConnection();
            if ("path" in ref && ref.path !== account.username) throw new RepositoryProviderError("NOT_ACCESSIBLE");
            if ("id" in ref) {
                const source = object((await this.http.call(`/namespaces/${inputId(ref.id)}`)).body);
                const ns = userNamespace(source);
                if (source.kind !== "user" || ns.id !== ref.id || ns.path !== account.username)
                    throw new RepositoryProviderError("NOT_ACCESSIBLE");
                return ns;
            }
            for (let page = 1; page <= 100; page++) {
                const result = await this.http.call("/namespaces", { query: { ...pageQuery(page), search: account.username } });
                const listed = mapPage(result, page, object);
                const own = listed.items.find(namespace => namespace.kind === "user" && namespace.full_path === account.username);
                if (own) return userNamespace(own);
                if (!listed.nextPage) break;
            }
            throw new RepositoryProviderError("NOT_ACCESSIBLE");
        }
        if (ref.kind && ref.kind !== "group" && ref.kind !== "subgroup") throw new RepositoryProviderError("INVALID_INPUT");
        const group = "id" in ref ? inputId(ref.id) : fileSegments(ref.path).join("%2F");
        const ns = namespace((await this.http.call(`/groups/${group}`)).body);
        if ("id" in ref && ns.id !== ref.id || ref.kind && ns.kind !== ref.kind) throw new RepositoryProviderError("NOT_ACCESSIBLE");
        return ns;
    }

    async listRepositories(namespaceId: string, page = 1, namespaceRef?: ProviderNamespaceRef) {
        const nsId = inputId(namespaceId);
        const ns = await this.getNamespace({ id: nsId, kind: namespaceRef?.kind });
        // A user namespace lists its own projects; a group never includes unselected subgroups.
        const path = ns.kind === "user" ? `/users/${segment(ns.path)}/projects` : `/groups/${nsId}/projects`;
        const result = await this.http.call(path, { query: {
            ...pageQuery(page), with_shared: false, include_subgroups: false,
        } });
        const listed = mapPage(result, page, repository);
        return { ...listed, items: listed.items.filter(item => item.namespace.id === ns.id && item.namespace.kind === ns.kind) };
    }

    async getRepository(repositoryId: string) {
        const r = this.scopedRepository((await this.http.call(projectPath(repositoryId))).body);
        if (r.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        await this.connection.assertRepositoryScope?.(r);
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
        await this.recheckScope(repositoryId);
        const r = this.scopedRepository((await this.http.call(projectPath(repositoryId), { method: "PUT", body: { description } })).body);
        if (r.id !== repositoryId) throw new RepositoryProviderError("INVALID_RESPONSE");
        await this.connection.assertRepositoryScope?.(r);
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
        const keys = mapPage(await this.http.call(`${projectPath(repositoryId)}/deploy_keys`, { query: pageQuery(page) }), page, deployKey);
        await this.recheckScope(repositoryId);
        return keys;
    }

    async getDeployKey(repositoryId: string, keyId: string) {
        const key = deployKey((await this.http.call(`${projectPath(repositoryId)}/deploy_keys/${inputId(keyId)}`)).body);
        if (key.id !== keyId) throw new RepositoryProviderError("INVALID_RESPONSE");
        await this.recheckScope(repositoryId);
        return key;
    }

    async addReadOnlyDeployKey(repositoryId: string, input: { title: string; publicKey: string }) {
        await this.recheckScope(repositoryId);
        const result = await this.http.call(`${projectPath(repositoryId)}/deploy_keys`, { method: "POST",
            body: { title: input.title, key: input.publicKey, can_push: false } });
        const key = deployKey(result.body);
        if (!key.readOnly) throw new RepositoryProviderError("INVALID_RESPONSE");
        return key;
    }

    async removeDeployKey(repositoryId: string, keyId: string) {
        await this.recheckScope(repositoryId);
        await this.http.call(`${projectPath(repositoryId)}/deploy_keys/${inputId(keyId)}`, { method: "DELETE" });
    }

    private scopedRepository(value: unknown) {
        const result = repository(value);
        if (this.connection.assertRepositoryScope) {
            const owner = object(object(value).namespace);
            if ((owner.kind !== "user" && owner.kind !== "group") || owner.full_path !== result.namespace.path
                || result.namespace.kind === "subgroup" && !result.namespace.parentId)
                throw new RepositoryProviderError("INVALID_RESPONSE");
        }
        return result;
    }

    private async recheckScope(repositoryId: string) {
        if (this.connection.assertRepositoryScope) await this.getRepository(repositoryId);
    }
}
