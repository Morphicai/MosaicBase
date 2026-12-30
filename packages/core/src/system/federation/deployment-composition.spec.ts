import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApplicationDiscoveryService } from '../service-ops/manifest/application-discovery.service';
import { DeploymentCompositionService } from './deployment-composition.service';
import type { ServiceRegistryService } from '../service-ops/service-registry.service';
import { assertServiceBaseline, type ServiceConfigurationBaseline } from '../service-ops/service-configuration';
import type { ServiceRegistryEntity } from '../service-ops/service-registry.entity';

const key = 'mosaic-default-site';
const oldAddress = 'http://portal:8086';
const address = 'http://default-site:8184';
const candidate = { key, baseUrl: address, healthPath: '/api/health', name: 'Mosaic default site', entryType: 'none' };

describe('Fresh Default Site deployment', () => {
    const original = { file: process.env.MOSAIC_COMPOSITION_FILE, portal: process.env.MOSAIC_PORTAL_BASE_URL };
    let directory: string;
    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'mosaic-composition-'));
        const file = join(directory, 'composition.json');
        writeFileSync(file, JSON.stringify({ services: [candidate], identities: [key, 'mosaic-portal'] }));
        process.env.MOSAIC_COMPOSITION_FILE = file;
        process.env.MOSAIC_PORTAL_BASE_URL = oldAddress;
    });
    afterEach(() => {
        rmSync(directory, { recursive: true, force: true });
        for (const [name, value] of Object.entries({ MOSAIC_COMPOSITION_FILE: original.file, MOSAIC_PORTAL_BASE_URL: original.portal })) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });

    function fixture(existing: object | null) {
        const registry = {
            getRawByKey: jest.fn().mockResolvedValue(existing),
            getByKey: jest.fn().mockResolvedValue(existing),
            list: jest.fn().mockResolvedValue([]),
            upsert: jest.fn((_key: string, _entry: unknown, _by: string, baseline: ServiceConfigurationBaseline) =>
                assertServiceBaseline(existing as ServiceRegistryEntity | null, baseline)),
        };
        return { registry, service: new DeploymentCompositionService(registry as unknown as ServiceRegistryService) };
    }

    it('registers the renderer only when absent', async () => {
        const { registry, service } = fixture(null);
        await service.onApplicationBootstrap();
        expect(registry.upsert).toHaveBeenCalledWith(key, candidate, 'deployment', { expectedRevision: 0 });
    });

    it.each([{ baseUrl: address }, { baseUrl: 'https://custom.example' }, { baseUrl: oldAddress, healthPath: '/custom-health' }])(
        'preserves an independent address or custom health path: %j', async (saved) => {
            const { registry, service } = fixture({ key, entryType: 'none', ...saved });
            await service.onApplicationBootstrap();
            expect(registry.upsert).not.toHaveBeenCalled();
        },
    );

    it('approves a fresh bundled Blog only through its verified V2 declaration', async () => {
        writeFileSync(process.env.MOSAIC_COMPOSITION_FILE!, JSON.stringify({ services: [], bundledBlog: address }));
        const identity = { id: 42, key: 'zone-content', baseUrl: address, enabled: true, trustLevel: 'first-party' };
        const { registry } = fixture(identity);
        const discovery = {
            register: jest.fn().mockResolvedValue({
                key: identity.key, serviceId: identity.id, serviceRevision: 1, sourceRevision: 1, state: 'pending', candidate: {
                    integrationFingerprint: 'fingerprint',
                    declaration: { entries: [
                        { id: 'blog', type: 'page', pathPattern: '/blog/*', basePath: '/blog' },
                        { id: 'locale', type: 'page', pathPattern: '/:locale/blog/*', basePath: '/' },
                        { id: 'assets', type: 'asset', pathPattern: '/content-static/*', basePath: '/content-static' },
                    ] },
                },
            }),
            approve: jest.fn(),
        };
        const composition = new DeploymentCompositionService(registry as unknown as ServiceRegistryService,
            discovery as unknown as ApplicationDiscoveryService);
        await composition.onApplicationBootstrap();
        await composition.prepareBundledBlog();
        await composition.prepareBundledBlog();
        expect(registry.upsert).not.toHaveBeenCalled();
        expect(discovery.register).toHaveBeenCalledWith(address, 'deployment', 'zone-content');
        expect(discovery.approve).toHaveBeenCalledTimes(1);
        expect(discovery.approve).toHaveBeenCalledWith('zone-content', expect.objectContaining({
            expectedServiceId: identity.id, selectedPages: ['blog'], primaryAssets: ['assets'],
        }), 'deployment');
    });

    const assets = { key: 'zone-content-blog-assets', pathPattern: '/content-static/:group/*', scope: 'zone-content-blog-assets' };
    const blog = { key: 'zone-content-blog-plain', pathPattern: '/blog/*', scope: 'zone-content-blog-plain' };
    function useBlogRoutes() {
        writeFileSync(process.env.MOSAIC_COMPOSITION_FILE!, JSON.stringify({ services: [], optionalRouteGroups: [[assets, blog]] }));
    }

    it('installs only missing bundled blog routes and preserves disabled routes', async () => {
        useBlogRoutes();
        const { registry, service } = fixture(null);
        registry.list.mockResolvedValue([{ ...blog, enabled: false }]);
        await service.onApplicationBootstrap();
        expect(registry.upsert).toHaveBeenCalledTimes(1);
        expect(registry.upsert).toHaveBeenCalledWith(assets.key, assets, 'deployment', { expectedRevision: 0 });
    });

    it.each([
        { key: 'other-blog', pathPattern: '/blog/*', scope: 'other-blog' },
        { key: 'other-assets', pathPattern: '/other-assets/*', scope: assets.scope },
        { ...blog, pathPattern: '/writing/*' },
    ])('skips the optional route group when an existing service takes precedence: %j', async saved => {
        useBlogRoutes();
        const { registry, service } = fixture(null);
        registry.list.mockResolvedValue([saved]);
        await service.onApplicationBootstrap();
        expect(registry.upsert).not.toHaveBeenCalled();
    });
});
