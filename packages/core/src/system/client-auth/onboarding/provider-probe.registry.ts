import { BadRequestException, Injectable } from "@nestjs/common";
import {
    AuthProviderConnection,
    ProviderProbeAdapter,
    ProviderProbeInput,
    ProviderProbeResult,
    assertProviderProbeResult,
} from "@mosaic-base/auth-provider-contract";

@Injectable()
export class ProviderProbeRegistry {
    private readonly probes = new Map<string, ProviderProbeAdapter>();

    register(driverKey: string, probe: ProviderProbeAdapter): void {
        if (!/^[a-z][a-z0-9-]{0,63}$/.test(driverKey)) throw new Error(`Invalid probe driver key: ${driverKey}`);
        if (this.probes.has(driverKey)) throw new Error(`Provider Probe is registered twice: ${driverKey}`);
        this.probes.set(driverKey, probe);
    }

    has(driverKey: string): boolean { return this.probes.has(driverKey); }

    async probe(driverKey: string, connection: AuthProviderConnection, context: ProviderProbeInput["context"] = {}): Promise<ProviderProbeResult> {
        const adapter = this.probes.get(driverKey);
        if (!adapter) throw new BadRequestException(`Provider Probe is not registered: ${driverKey}`);
        const result = await adapter.probe({ providerKind: adapter.providerKind, connection, context });
        assertProviderProbeResult(result);
        return result;
    }
}
