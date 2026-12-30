import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { Interval } from '@nestjs/schedule';
import { ApplicationDiscoveryService } from '../service-ops/manifest/application-discovery.service';
import { ServiceRegistryService } from '../service-ops/service-registry.service';

/** Trusted deployment input initializes absent records; saved administrative choices win. */
@Injectable()
export class DeploymentCompositionService implements OnApplicationBootstrap {
    private readonly logger = new Logger(DeploymentCompositionService.name);
    private bundledBlog?: string;
    private preparingBlog = false;

    constructor(private readonly registry: ServiceRegistryService, private readonly discovery?: ApplicationDiscoveryService) {}
    async onApplicationBootstrap() {
        if (!process.env.MOSAIC_COMPOSITION_FILE) return;
        const data = JSON.parse(readFileSync(process.env.MOSAIC_COMPOSITION_FILE, 'utf8'));
        if (!Array.isArray(data.services)) throw new Error('Invalid deployment composition');
        for (const service of data.services) {
            const existing = await this.registry.getRawByKey(service.key);
            if (!existing) await this.registry.upsert(service.key, service, 'deployment', { expectedRevision: 0 });
        }
        if (typeof data.bundledBlog === 'string') this.bundledBlog = data.bundledBlog;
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

    @Interval(5_000)
    async prepareBundledBlog() {
        const origin = this.bundledBlog;
        if (!origin || !this.discovery || this.preparingBlog) return;
        this.preparingBlog = true;
        try {
            const identity = await this.registry.getRawByKey('zone-content');
            if (!identity?.enabled || identity.baseUrl !== origin || identity.trustLevel !== 'first-party') {
                this.bundledBlog = undefined;
                return;
            }
            const rows = await this.registry.list();
            if (rows.some(row => row.key === 'zone-content-blog-plain' || row.key === 'zone-content-blog-assets' ||
                row.pathPattern === '/blog/*' || row.pathPattern === '/content-static/*')) {
                // Existing installations are converted explicitly by their operator.
                this.bundledBlog = undefined;
                return;
            }
            const candidate = await this.discovery.register(origin, 'deployment', identity.key);
            if (candidate.state === 'active') {
                this.bundledBlog = undefined;
                return;
            }
            if (!candidate.candidate || candidate.key !== identity.key || candidate.serviceId !== identity.id) return;
            const { declaration } = candidate.candidate;
            const published = declaration.entries.filter(entry => entry.type !== 'page' || entry.id === 'blog');
            if (published.length !== 2 || !published.some(entry => entry.type === 'page' && entry.id === 'blog' &&
                entry.pathPattern === '/blog/*' && entry.basePath === '/blog') ||
                !published.some(entry => entry.type === 'asset' && entry.id === 'assets' &&
                    entry.pathPattern === '/content-static/*' && entry.basePath === '/content-static')) return;
            await this.discovery.approve(identity.key, {
                expectedServiceId: candidate.serviceId, expectedRevision: candidate.serviceRevision,
                expectedSourceRevision: candidate.sourceRevision, expectedDeploymentAttempt: null,
                expectedFingerprint: candidate.candidate.integrationFingerprint,
                grants: ['shell-config:read'], selectedPages: ['blog'], primaryAssets: ['assets'],
                pageEntries: [{ id: 'blog', name: 'blog', portalVisibility: 'primary', pathMode: 'declared' }],
            }, 'deployment');
            this.bundledBlog = undefined;
        } catch (error) {
            if (error instanceof Error && error.message.startsWith('APPLICATION_DISCOVERY_HTTP_')) return;
            this.logger.warn('Bundled Blog approval is waiting for its declaration or route availability.');
        } finally {
            this.preparingBlog = false;
        }
    }
}
