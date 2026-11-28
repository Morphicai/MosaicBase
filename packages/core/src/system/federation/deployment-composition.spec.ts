import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
});
