import { ProviderConnection, RepositoryProvider, RepositoryProviderError, RepositoryProviderKind } from "./contracts";
import { GiteaRepositoryProvider } from "./gitea";
import { GitLabRepositoryProvider } from "./gitlab";

export * from "./contracts";
export { canonicalRepositoryBaseUrl } from "./transport";

export function createRepositoryProvider(kind: RepositoryProviderKind, connection: ProviderConnection): RepositoryProvider {
    if (kind === "gitea") return new GiteaRepositoryProvider(connection);
    if (kind === "gitlab") return new GitLabRepositoryProvider(connection);
    throw new RepositoryProviderError("INVALID_INPUT");
}
