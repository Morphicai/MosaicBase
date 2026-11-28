import 'reflect-metadata';
import { randomUUID } from 'crypto';
import { mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Connection, createConnection } from 'typeorm';
import { FederationApplicationEntity, FederationModuleEntity, FederationRevisionState } from './test-helpers/historical-federation.entity';
import { FederationService } from './test-helpers/historical-federation.service';
import { ServiceRegistryEntity } from '../service-ops/service-registry.entity';
import { defaultGrantsFor } from '../service-ops/service-trust.constants';
const migrations = readdirSync(join(__dirname, '../../migrations')).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, '../../migrations', name)))) as any[];
describe('Federation configuration with real SQLite migrations', () => {
    let db: Connection, service: FederationService;
    const directory = mkdtempSync(join(tmpdir(), 'mosaic-mf-sqlite-'));
    const options = () => ({ name: randomUUID(), type: 'better-sqlite3' as const, database: join(directory, 'config.sqlite'), entities: [FederationModuleEntity, FederationApplicationEntity, FederationRevisionState, ServiceRegistryEntity], migrations, synchronize: false });
    const module = (target = 'browser') => ({ name: 'Test module', target, entry: 'https://mf.example/mf-manifest.json', expose: './sdk', enabled: true });
    const application = (extra: Record<string, unknown> = {}) => ({ name: 'App', enabled: true, ownerServiceKey: null, browser: { shell: 'browser', bindings: { 'i18n.messages': 'browser' } }, node: null, expectedRevision: 0, ...extra });
    beforeAll(async () => { db = await createConnection(options()); await db.runMigrations(); service = new FederationService(db); });
    afterAll(async () => { if (db?.isConnected) await db.close(); rmSync(directory, { recursive: true, force: true }); });
    it('validates keys, URLs, names, uniqueness and references without executing modules', async () => {
        await service.saveModule('browser', module(), true);
        await service.saveModule('node', module('node'), true);
        await expect(service.saveModule('browser', module(), true)).rejects.toMatchObject({ status: 409 });
        await expect(service.saveModule('wrong', { ...module(), entry: 'https://user:secret@host/mf.json' }, true)).rejects.toMatchObject({ status: 400 });
        await expect(service.saveModule('wrong', { ...module(), enabled: 'true' }, true)).rejects.toMatchObject({ status: 400 });
        await service.saveApplication('app', application());
        await expect(service.removeModule('browser', {expectedRevision:1})).rejects.toMatchObject({ status: 409 });
        await expect(service.saveModule('browser', {...module('node'),expectedRevision:1})).rejects.toMatchObject({ status: 409 });
        await expect(service.saveApplication('app', application({ expectedRevision:1, name: 'Must not persist', browser: { shell: 'browser', bindings: { valid: 'browser', invalid: 'node' } } }))).rejects.toMatchObject({ status: 400 });
        expect((await service.getApplication('app')).name).toBe('App');
    });
    it('reads current browser projection only and persists across real connection restart', async () => {
        await db.close(); db = await createConnection(options()); await db.runMigrations(); service = new FederationService(db);
        const bootstrap = await service.browserBootstrap('app');
        expect(Object.keys(bootstrap.modules)).toEqual(['browser']);
        expect(JSON.stringify(bootstrap)).not.toContain('ownerServiceKey');
        expect(JSON.stringify(bootstrap)).not.toContain('rowRevision');
        expect((await service.getModule('node')).target).toBe('node');
        await service.saveModule('browser', { ...module(), enabled: false, expectedRevision:1 });
        expect((await service.browserBootstrap('app')).modules.browser.enabled).toBe(false);
        await service.saveModule('browser', {...module(),expectedRevision:2});
    });
    it('requires the owner, keeps default grants explicit, rejects disabled owners and apps', async () => {
        await db.getRepository(ServiceRegistryEntity).save({ key: 'owner', name: 'Owner', baseUrl: 'http://localhost:1', enabled: true });
        await service.saveApplication('private-app', application({ ownerServiceKey: 'owner', node: { shell: 'node', bindings: { 'i18n.messages': 'node' } } }));
        expect(defaultGrantsFor('first-party')).not.toContain('shell-config:read');
        await expect(service.nodeBootstrap('private-app', 'other')).rejects.toMatchObject({ status: 403 });
        const config = await service.nodeBootstrap('private-app', 'owner');
        expect(Object.keys(config.node.modules)).toEqual(['node']);
        expect(Object.keys(config.browser.modules)).toEqual(['browser']);
        await db.getRepository(ServiceRegistryEntity).update({ key: 'owner' }, { enabled: false });
        await expect(service.browserBootstrap('private-app')).rejects.toMatchObject({ status: 404 });
        await service.saveApplication('app', application({ enabled: false, expectedRevision:1 }));
        await expect(service.browserBootstrap('app')).rejects.toMatchObject({ status: 404 });
    });
    it('requires captured revisions for module/application changes and both delete paths', async () => {
        const original = await service.saveModule('delete-test', module(), true);
        await expect(service.saveModule(original.key, module())).rejects.toMatchObject({status:400});
        const updated = await service.saveModule(original.key, {...module(), name:'New module',expectedRevision:original.rowRevision});
        await expect(service.removeModule(original.key, {expectedRevision:original.rowRevision})).rejects.toMatchObject({status:409});
        await expect(service.saveModule(original.key, {...module(),expectedRevision:original.rowRevision})).rejects.toMatchObject({status:409});
        const app = await service.saveApplication('delete-app', application({browser:{shell:original.key,bindings:{}}}));
        await expect(service.saveApplication(app.appId, application())).rejects.toMatchObject({status:409});
        await expect(service.removeApplication(app.appId, {})).rejects.toMatchObject({status:400});
        const current = await service.saveApplication(app.appId, application({expectedRevision:app.rowRevision,browser:{shell:original.key,bindings:{}}}));
        await expect(service.removeApplication(app.appId, {expectedRevision:app.rowRevision})).rejects.toMatchObject({status:409});
        await expect(service.removeModule(original.key, {expectedRevision:updated.rowRevision})).rejects.toMatchObject({status:409});
        await service.removeApplication(app.appId, {expectedRevision:current.rowRevision});
        await expect(service.browserBootstrap(app.appId)).rejects.toMatchObject({status:404});
        await service.removeModule(original.key, {expectedRevision:updated.rowRevision});
        await expect(service.getModule(original.key)).rejects.toMatchObject({status:404});
    });
    it('concurrent browser/node bootstrap reads are bounded and do not nest SQLite transactions', async () => {
        await db.getRepository(ServiceRegistryEntity).update({ key: 'owner' }, { enabled: true });
        const reads = await Promise.all(Array.from({ length: 10 }, (_, index) => index % 2 ? service.nodeBootstrap('private-app', 'owner') : service.browserBootstrap('private-app')));
        expect(reads).toHaveLength(10);
    });
    it('stores only explicit operations relations, keeps the owner and strips management metadata from both bootstrap targets', async () => {
        await db.getRepository(ServiceRegistryEntity).save([
            {key:'ops-admin',name:'Management',baseUrl:'http://localhost:1',enabled:true},
            {key:'same-url-unrelated',name:'Unrelated',baseUrl:'http://localhost:1',enabled:true},
        ]);
        const config=application({ownerServiceKey:'owner',entryServiceKeys:['ops-admin','ops-admin','owner'],node:{shell:'node',bindings:{}}});
        const saved=await service.saveApplication('operations-app',config);
        expect(saved.entryServiceKeys).toEqual(['ops-admin','owner']);
        expect((await service.getApplication('operations-app')).entryServiceKeys).not.toContain('same-url-unrelated');
        const row=await db.getRepository(FederationApplicationEntity).findOneOrFail('operations-app');
        expect(row.entryServiceKeys).toEqual(['ops-admin']);expect(row.config).not.toHaveProperty('entryServiceKeys');
        const runtime=await service.nodeBootstrap('operations-app','owner');
        expect(JSON.stringify(runtime)).not.toContain('entryServiceKeys');expect(JSON.stringify(runtime)).not.toContain('ops-admin');
        await expect(service.saveApplication('operations-app',{...config,entryServiceKeys:['missing'],expectedRevision:saved.rowRevision})).rejects.toMatchObject({status:400});
        await expect(service.saveApplication('operations-app',{...config,entryServiceKeys:Array(33).fill('ops-admin'),expectedRevision:saved.rowRevision})).rejects.toMatchObject({status:400});
    });
    it('preserves operations relations for MF-only edits and requires the captured revision to explicitly detach them', async () => {
        const previous=await service.getApplication('operations-app');
        const changed=await service.saveApplication('operations-app',application({ownerServiceKey:'owner',name:'New selection',node:{shell:'node',bindings:{}},expectedRevision:previous.rowRevision}));
        expect(changed.entryServiceKeys).toEqual(['ops-admin','owner']);
        const {rowRevision:oldRevision,...oldFields}=previous;
        await expect(service.saveApplication('operations-app',{...oldFields,entryServiceKeys:[],expectedRevision:oldRevision})).rejects.toMatchObject({status:409});
        const {rowRevision:currentRevision,...fields}=changed;
        const detached=await service.saveApplication('operations-app',{...fields,entryServiceKeys:[],expectedRevision:currentRevision});
        expect(detached.entryServiceKeys).toEqual(['owner']);
        expect((await service.getApplication('operations-app')).entryServiceKeys).toEqual(['owner']);
        expect(await db.getRepository(ServiceRegistryEntity).findOne({key:'ops-admin'})).toBeDefined();
    });
    it('does not let an old module/application page target a deleted-and-recreated key', async () => {
        const oldModule = await service.saveModule('recreated-module', module(), true);
        await service.removeModule(oldModule.key,{expectedRevision:oldModule.rowRevision});
        const currentModule = await service.saveModule(oldModule.key,{...module(),name:'Recreated module'},true);
        expect(currentModule.rowRevision).toBeGreaterThan(oldModule.rowRevision);
        await expect(service.removeModule(oldModule.key,{expectedRevision:oldModule.rowRevision})).rejects.toMatchObject({status:409});
        const oldApp = await service.saveApplication('recreated-app',application());
        await service.removeApplication(oldApp.appId,{expectedRevision:oldApp.rowRevision});
        const currentApp = await service.saveApplication(oldApp.appId,application({name:'Recreated application'}));
        expect(currentApp.rowRevision).toBeGreaterThan(oldApp.rowRevision);
        await expect(service.removeApplication(oldApp.appId,{expectedRevision:oldApp.rowRevision})).rejects.toMatchObject({status:409});
        await expect(service.saveApplication(oldApp.appId,application({expectedRevision:oldApp.rowRevision,name:'Old page'}))).rejects.toMatchObject({status:409});
        expect((await service.getApplication(currentApp.appId)).name).toBe('Recreated application');
    });
});
