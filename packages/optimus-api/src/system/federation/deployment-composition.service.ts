import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { ServiceRegistryService } from '../service-ops/service-registry.service';
import { FederationService } from './federation.service';

/** Trusted deployment input initializes absent records; saved administrative choices win. */
@Injectable()
export class DeploymentCompositionService implements OnApplicationBootstrap {
    constructor(private readonly federation: FederationService, private readonly registry: ServiceRegistryService) {}
    async onApplicationBootstrap() {
        if (!process.env.MOSAIC_COMPOSITION_FILE) return;
        const data = JSON.parse(readFileSync(process.env.MOSAIC_COMPOSITION_FILE, 'utf8'));
        if (![data.services, data.modules, data.applications].every(Array.isArray)) throw new Error('Invalid deployment composition');
        for (const service of data.services) {
            if (!(await this.registry.getRawByKey(service.key))) await this.registry.upsert(service.key, service, 'deployment', { expectedRevision: 0 });
        }
        const knownApps = new Set((await this.federation.listApplications()).map(app => app.appId));
        const knownModules = new Set((await this.federation.listModules()).map(module => module.key));
        for (const app of data.applications) {
            if (knownApps.has(app.appId)) continue;
            const references = [app.browser, app.node].filter(Boolean).flatMap(selection => [selection.shell, ...Object.values(selection.bindings)]);
            for (const key of new Set(references)) {
                if (knownModules.has(key as string)) continue;
                const module = data.modules.find(module => module.key === key);
                if (!module) throw new Error('Missing deployment MF definition');
                await this.federation.saveModule(module.key, module, true); knownModules.add(module.key);
            }
            await this.federation.saveApplication(app.appId, { ...app, expectedRevision: 0 });
        }
    }
}
