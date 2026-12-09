export type RepositoryProviderKind = "gitea" | "github" | "gitlab";
export type RepositoryCredential = { kind: "access-token" | "oauth"; token: string }
    | { kind: "github-app"; appId: string; installationId: string; privateKey: string };

export interface ProviderConnection {
    baseUrl: string;
    credential: () => Promise<RepositoryCredential>;
    fetch?: typeof globalThis.fetch;
    timeoutMs?: number;
    /** Optional policy check after resolving a repository to its current namespace. */
    assertRepositoryScope?: (repository: Repository) => void;
}

export interface ProviderIdentity { id: string; username: string }
export interface ProviderNamespace { id: string; path: string }
export interface Repository {
    id: string;
    namespace: ProviderNamespace;
    name: string;
    path: string;
    description: string;
    visibility: "private" | "internal" | "public";
    sshUrl: string;
    webUrl: string;
    defaultBranch: string | null;
    archived: boolean;
}
export interface Branch { name: string; sha: string }
export interface Commit { sha: string; title: string }
export interface RepositoryFile { path: string; commitSha: string; content: Uint8Array }
export interface DeployKey { id: string; title: string; publicKey: string; readOnly: boolean }
export interface Page<T> { items: T[]; nextPage: number | null }

export interface RepositoryProvider {
    inspectConnection(): Promise<ProviderIdentity>;
    getNamespace(namespace: { id: string } | { path: string }): Promise<ProviderNamespace>;
    listRepositories(namespaceId: string, page?: number): Promise<Page<Repository>>;
    getRepository(repositoryId: string): Promise<Repository>;
    createRepository(input: { namespaceId: string; name: string; description?: string }): Promise<Repository>;
    updateDescription(repositoryId: string, description: string): Promise<Repository>;
    listBranches(repositoryId: string, page?: number): Promise<Page<Branch>>;
    listCommits(repositoryId: string, branch: string, page?: number): Promise<Page<Commit>>;
    readFileAtCommit(repositoryId: string, commitSha: string, path: string): Promise<RepositoryFile>;
    listDeployKeys(repositoryId: string, page?: number): Promise<Page<DeployKey>>;
    getDeployKey(repositoryId: string, keyId: string): Promise<DeployKey>;
    addReadOnlyDeployKey(repositoryId: string, input: { title: string; publicKey: string }): Promise<DeployKey>;
    removeDeployKey(repositoryId: string, keyId: string): Promise<void>;
}

export type ProviderErrorCode = "INVALID_INPUT" | "AUTHENTICATION_FAILED" | "FORBIDDEN" | "NOT_ACCESSIBLE"
    | "CONFLICT" | "RATE_LIMITED" | "REMOTE_REJECTED" | "REMOTE_UNAVAILABLE" | "INVALID_RESPONSE";

export class RepositoryProviderError extends Error {
    constructor(readonly code: ProviderErrorCode, readonly status?: number) {
        super(code);
        this.name = "RepositoryProviderError";
    }
}
