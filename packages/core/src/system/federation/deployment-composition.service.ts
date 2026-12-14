import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { ServiceRegistryService } from '../service-ops/service-registry.service';

/** Trusted deployment input initializes absent records; saved administrative choices win. */
@Injectable()
export class DeploymentCompositionService implements OnApplicationBootstrap {
    constructor(private readonly registry: ServiceRegistryService) {}
    async onApplicationBootstrap() {
        if (!process.env.MOSAIC_COMPOSITION_FILE) return;
        const data = JSON.parse(readFileSync(process.env.MOSAIC_COMPOSITION_FILE, 'utf8'));
        if (!Array.isArray(data.services)) throw new Error('Invalid deployment composition');
        for (const service of data.services) {
            const existing = await this.registry.getRawByKey(service.key);
            if (!existing) await this.registry.upsert(service.key, service, 'deployment', { expectedRevision: 0 });
        }
        for (const group of data.optionalRouteGroups ?? []) {
            const saved = await this.registry.list();
            const conflicts = group.some(route => saved.some(row => row.key === route.key
                ? row.pathPattern !== route.pathPattern || row.scope !== route.scope
                : row.pathPattern === route.pathPattern || row.scope === route.scope));
            if (conflicts) continue;
            for (const route of group) {
                if (!saved.some(row => row.key === route.key))
                    await this.registry.upsert(route.key, route, 'deployment', { expectedRevision: 0 });
            }
        }
    }
}
