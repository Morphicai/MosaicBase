import { createRepositoryProvider, repositoryOnboardingDescriptor } from "@mosaic-base/repository-provider";
import type {
    ProviderConnection, RepositoryOnboardingDescriptor, RepositoryProvider, RepositoryProviderKind,
} from "@mosaic-base/repository-provider";
import { RemoteEndpointPolicy } from "../onboarding/remote-endpoint-policy";

/** Repository onboarding descriptors use the existing repository factory for all repository operations. */
export class RepositoryOnboardingRegistry {
    private readonly descriptors = new Map<RepositoryProviderKind, RepositoryOnboardingDescriptor>();

    constructor(
        private readonly factory: typeof createRepositoryProvider,
        kinds: readonly RepositoryProviderKind[] = ["github", "gitea", "gitlab"],
        private readonly endpointPolicy: RemoteEndpointPolicy = new RemoteEndpointPolicy(),
    ) {
        for (const kind of kinds) this.descriptors.set(kind, repositoryOnboardingDescriptor(kind));
    }

    list(): RepositoryOnboardingDescriptor[] {
        return [...this.descriptors.values()].map(clone);
    }

    describe(kind: RepositoryProviderKind): RepositoryOnboardingDescriptor {
        const descriptor = this.descriptors.get(kind);
        if (!descriptor) throw new Error("SETUP_CAPABILITY_UNSUPPORTED");
        return clone(descriptor);
    }

    provider(kind: RepositoryProviderKind, connection: ProviderConnection): RepositoryProvider {
        this.describe(kind);
        // Every setup-owned provider call goes through the shared policy transport: the Agent cannot
        // disable DNS/private-network checks or redirects through provider options, and a caller-supplied
        // fetch never replaces the deployment transport (design D6).
        const { fetch: _callerFetch, ...safe } = connection;
        return this.factory(kind, { ...safe, fetch: this.endpointPolicy.fetch });
    }
}

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
