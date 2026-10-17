import { assertProviderDriver, assertProviderExtension, ProviderExtension, runProviderConformanceSuite } from '@mosaic-base/auth-provider-contract';
import { configuredAuthMf, DeployedAuthMf } from '../auth-mf.config';
import type { LoadModule } from '@mosaic-base/shell';

export const AUTH_FEDERATED_EXTENSIONS = Symbol('AUTH_FEDERATED_EXTENSIONS');
export interface DeployedProviderExport {
    extension: ProviderExtension;
    fixture: Parameters<typeof runProviderConformanceSuite>[1];
}

/** This startup-only loader is never called from the Connection/request path. */
export async function loadDeployedAuthProviders(
    selections: readonly DeployedAuthMf[] = configuredAuthMf(),
    load?: LoadModule,
): Promise<ProviderExtension[]> {
    if (!selections.length) return [];
    if (!load) {
        const { createNodeModuleLoader } = await import('@mosaic-base/shell/node');
        load = createNodeModuleLoader({ timeoutMs: 10_000 }).load;
    }
    const extensions: ProviderExtension[] = [];
    for (const selected of selections) {
        const module = await load({ key: `auth-provider-${selected.driverKey}`, target: 'node', entry: selected.entry, expose: selected.expose, enabled: true }) as { createProviderExtension?: () => Promise<DeployedProviderExport> | DeployedProviderExport };
        if (typeof module?.createProviderExtension !== 'function') throw new Error('Auth MF must export createProviderExtension');
        await bounded(async () => {
            const bundle = await module.createProviderExtension!();
            const extension = bundle?.extension;
            assertProviderExtension(extension);
            if (extension.manifest.providerKind !== selected.providerKind || extension.manifest.driverKey !== selected.driverKey ||
                !extension.runtime || extension.runtime.driverKey !== selected.driverKey || !extension.config || extension.config.manifest.driverKey !== selected.driverKey ||
                Object.values(extension.config.manifest.runtimeMethods || {}).some(method => method.driverKey !== selected.driverKey) ||
                extension.runtimes?.length || extension.management || extension.probe) throw new Error('Auth MF must match the deployment-selected runtime/config scope');
            assertProviderDriver(extension.runtime);
            for (const method of ['inspect', 'describeMethod', 'checkRuntime', 'describePublicMethod'] as const)
                if (typeof extension.config[method] !== 'function') throw new Error('Auth MF requires a complete configuration adapter');
            if (!bundle.fixture?.expiredInput || !bundle.fixture?.replayInput) throw new Error('Auth MF requires success, expiry and replay conformance fixtures');
            await runProviderConformanceSuite(extension.runtime, bundle.fixture);
            extensions.push(extension);
        });
    }
    return extensions;
}

async function bounded<T>(operation: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    try { return await Promise.race([operation(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Auth MF factory/conformance timed out')), 10_000); })]); }
    finally { clearTimeout(timer!); }
}
