import { ProviderConnection, RepositoryProvider, RepositoryProviderError, RepositoryProviderKind } from "./contracts";
import { GiteaRepositoryProvider } from "./gitea";
import { GitLabRepositoryProvider } from "./gitlab";
import { GitHubRepositoryProvider } from "./github";

export * from "./contracts";
export * from "./retry-after";
export * from "./onboarding";
export { canonicalRepositoryBaseUrl } from "./transport";
export * from "./github-app";

export function createRepositoryProvider(kind: RepositoryProviderKind, connection: ProviderConnection): RepositoryProvider {
    if (kind === "gitea") return new GiteaRepositoryProvider(connection);
    if (kind === "github") return new GitHubRepositoryProvider(connection);
    if (kind === "gitlab") return new GitLabRepositoryProvider(connection);
    throw new RepositoryProviderError("INVALID_INPUT");
}
