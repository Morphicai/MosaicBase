import { ConflictException, Injectable, Logger, OnModuleDestroy, ServiceUnavailableException } from "@nestjs/common";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { ConnectionRef, NodePaymentCapability, PaymentProvider } from "@mosaic-base/commerce-contract";
import { MosaicServerSdk, MosaicServiceClient, ServiceClientError } from "@mosaic-base/server-sdk";
import type { RegistryPair } from "@mosaic-base/shell/contracts";

const runtimeRequire = createRequire(__filename);
type ShellBootstrap = typeof import("@mosaic-base/shell/bootstrap");
type NodeLoader = typeof import("@mosaic-base/shell/node");

@Injectable()
export class CommerceFederatedProviders implements OnModuleDestroy {
    private readonly logger = new Logger(CommerceFederatedProviders.name);
    private configuration?: Promise<RegistryPair>;
    private sdk?: MosaicServerSdk;
    private loader?: ReturnType<NodeLoader["createNodeModuleLoader"]>;
    private readonly capabilities = new Map<string, Promise<NodePaymentCapability>>();
    private readonly shells = new Set<Awaited<ReturnType<ShellBootstrap["startShell"]>>>();

    private credential() {
        const path = process.env.COMMERCE_MF_CREDENTIAL_FILE;
        if (!path) return process.env.COMMERCE_MF_CREDENTIAL;
        try { return readFileSync(path, "utf8").trim(); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }

    private snapshot(credential: string) {
        if (this.configuration) return this.configuration;
        const baseUrl = process.env.MOSAIC_API_URL;
        const serviceKey = process.env.MOSAIC_SERVICE_KEY;
        if (!baseUrl || !serviceKey) throw new ServiceUnavailableException("Commerce MF host identity is unavailable");
        this.sdk ??= new MosaicServerSdk({ baseUrl, serviceKey, serviceIdentitySecret: process.env.SERVICE_IDENTITY_SECRET });
        const { createNodeModuleLoader } = runtimeRequire("@mosaic-base/shell/node") as NodeLoader;
        this.loader ??= createNodeModuleLoader({ privateAssets: { origin: baseUrl, credential } });
        this.configuration = this.sdk.getRegistrySnapshot<RegistryPair>(credential).catch(error => {
            this.configuration = undefined;
            throw error;
        });
        return this.configuration;
    }

    async candidates() {
        const credential = this.credential();
        if (!credential) return [];
        const pair = await this.snapshot(credential);
        return Object.values(pair.node.capabilities).flatMap(entry => {
            const match = /^app\.([a-z][a-z0-9-]{0,49})\.payment$/.exec(entry.key);
            return match ? [{ serviceKey: match[1], capabilityId: entry.key, contractMajor: entry.contractMajor,
                browser: Boolean(pair.browser.capabilities[entry.key]), version: entry.version }] : [];
        });
    }

    async release(connection: ConnectionRef) {
        const credential = this.credential();
        if (!credential || !connection.capability) return { selected: null, loaded: null };
        const { capabilityId, contractMajor } = connection.capability;
        const running = await this.snapshot(credential);
        const current = await this.sdk!.getRegistrySnapshot<RegistryPair>(credential);
        const selection = current.node.capabilities[capabilityId];
        const runningEntry = running.node.capabilities[capabilityId];
        return {
            selected: selection?.contractMajor === contractMajor ? selection.version : null,
            loaded: this.capabilities.has(JSON.stringify(connection.capability)) && runningEntry?.contractMajor === contractMajor
                ? runningEntry.version : null,
        };
    }

    async resolve(connection: ConnectionRef): Promise<PaymentProvider> {
        const binding = connection.capability;
        const credential = this.credential();
        if (!binding || !credential) throw new ServiceUnavailableException("Original payment capability is unavailable");
        if (!binding.capabilityId.startsWith(`app.${binding.serviceKey}.`)) throw new ConflictException("Provider capability does not match its service");
        const key = JSON.stringify(binding);
        let task = this.capabilities.get(key);
        if (!task) {
            task = this.load(connection, credential).catch(error => {
                this.capabilities.delete(key);
                this.logger.warn(`Could not load payment capability ${binding.capabilityId}`);
                if (error instanceof ConflictException) throw error;
                throw new ServiceUnavailableException("Original payment capability is unavailable");
            });
            this.capabilities.set(key, task);
        }
        const node = await task;
        if (!node.modes.includes(connection.mode)) throw new ConflictException("Provider does not support the payment mode");
        return {
            ...node,
            getProviderCode: () => connection.providerCode,
            mode: connection.mode,
            isAvailable: () => true,
            ...(node.subscriptions ? { connectionId: connection.connectionId, ...node.subscriptions } : {}),
        };
    }

    private async load(connection: ConnectionRef, credential: string) {
        const { serviceKey, scope, capabilityId, contractMajor } = connection.capability!;
        const pair = await this.snapshot(credential);
        const definition = pair.node.capabilities[capabilityId];
        if (!definition || definition.contractMajor !== contractMajor) throw new ConflictException("Payment capability or contract version is unavailable");
        const apiBaseUrl = process.env.MOSAIC_API_URL!;
        const client = new MosaicServiceClient({ gatewayUrl: apiBaseUrl, sdk: this.sdk! });
        const { bindRegistryPair, startShell } = runtimeRequire("@mosaic-base/shell/bootstrap") as ShellBootstrap;
        const shell = await startShell({ bootstrap: bindRegistryPair(pair, process.env.MOSAIC_SERVICE_KEY!).node, loader: this.loader!,
            host: { apiBaseUrl, contractMajors: { [capabilityId]: contractMajor }, capabilityOptions: { [capabilityId]: {
                call: async (operation: string, body: unknown) => {
                    if (!/^[a-z][a-z-]+$/.test(operation)) throw new ConflictException("Invalid payment operation");
                    try {
                        const result = await client.call({ targetServiceKey: serviceKey, scope, path: `/v1/${operation}`, method: "POST", body });
                        return result.data;
                    } catch (error) {
                        if (error instanceof ServiceClientError) {
                            if (error.status === 409) throw new ConflictException("Provider rejected the original payment terms");
                            throw new ServiceUnavailableException("Original payment provider is temporarily unavailable. Retry the same order.");
                        }
                        throw error;
                    }
                },
            } } } });
        try {
            const getSdk = shell.getSdk as (key: string) => Promise<unknown>;
            const capability = await getSdk(capabilityId) as NodePaymentCapability;
            if (!capability || typeof capability.pay !== "function" || typeof capability.query !== "function" ||
                typeof capability.inspectConnection !== "function" || !Array.isArray(capability.modes)) {
                throw new ConflictException("Invalid Node payment capability");
            }
            if (capability.checkout === "browser-mf" && pair.browser.capabilities[capabilityId]?.contractMajor !== contractMajor) {
                throw new ConflictException("Matching Browser payment capability is unavailable");
            }
            this.shells.add(shell);
            this.logger.log(`Loaded ${capabilityId} ${definition.version} from registry revision ${pair.node.revision}`);
            return capability;
        } catch (error) {
            await shell.dispose();
            throw error;
        }
    }

    async onModuleDestroy() {
        await Promise.all([...this.shells].map(shell => shell.dispose()));
        this.loader?.close();
        this.sdk?.clearCache();
    }
}
