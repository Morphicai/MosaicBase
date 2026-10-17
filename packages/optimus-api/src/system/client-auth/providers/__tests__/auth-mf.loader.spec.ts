import './federation-test-runtime';
import { configuredAuthMf } from '../../auth-mf.config';
import { loadDeployedAuthProviders } from '../auth-mf.loader';

const selection = { providerKind: 'mf-fixture', driverKey: 'mf-fixture', entry: 'http://localhost/mf-manifest.json', expose: './provider' };
function bundle() {
    const manifest = { providerKind: 'mf-fixture', driverKey: 'mf-fixture', contractVersion: '1.0.0', capabilities: [], manualPublicFields: [], runtimeSecretFields: [], provisioningCredentialFields: [] };
    const runtime = { driverKey: 'mf-fixture', begin: async () => ({ mode: 'form' }), complete: async (_connection, transaction, input) => {
        if (transaction.expiresAt.getTime() < Date.now() || input.replay) throw new Error('rejected');
        return { connectionId: 'c', issuer: 'fixture', subject: 'test', authenticatedAt: new Date(), evidence: { protocol: 'fixture' } };
    } };
    return { extension: { manifest, runtime, config: { manifest, inspect() {}, describeMethod() {}, checkRuntime() {}, describePublicMethod() {} }, conformance: {} },
        fixture: { connection: {}, transaction: { expiresAt: new Date(Date.now() + 60000) }, successInput: {}, expiredInput: {}, replayInput: { replay: true } } } as any;
}
describe('deployment-selected Auth MF', () => {
    const original = process.env.MOSAIC_AUTH_PROVIDER_MF;
    afterEach(() => { if (original === undefined) delete process.env.MOSAIC_AUTH_PROVIDER_MF; else process.env.MOSAIC_AUTH_PROVIDER_MF = original; });
    it('no selected provider loads no code', async () => {
        delete process.env.MOSAIC_AUTH_PROVIDER_MF;
        const load = jest.fn(); expect(await loadDeployedAuthProviders(undefined, load)).toEqual([]); expect(load).not.toHaveBeenCalled();
    });
    it('rejects malformed/credential-bearing/duplicate/extra-field deployment selections', () => {
        for (const value of ['{}', '[null]', JSON.stringify([{ ...selection, driverKey: true }]), JSON.stringify([{ ...selection, entry: 'https://user:secret@example.test/entry' }]), JSON.stringify([selection, selection]), JSON.stringify([{ ...selection, arbitraryCode: true }])]) {
            process.env.MOSAIC_AUTH_PROVIDER_MF = value; expect(() => configuredAuthMf()).toThrow();
        }
        process.env.MOSAIC_AUTH_PROVIDER_MF = JSON.stringify([selection]); expect(configuredAuthMf()).toEqual([selection]);
    });
    it('runs the existing success/expired/replay suite before returning a selected extension', async () => {
        const item = bundle(), complete = jest.spyOn(item.extension.runtime, 'complete');
        const load = jest.fn(async (_definition: unknown) => ({ createProviderExtension: () => item }));
        expect(await loadDeployedAuthProviders([selection], load)).toEqual([item.extension]);
        expect(complete).toHaveBeenCalledTimes(3);
        expect(load.mock.calls[0][0]).toMatchObject({ target: 'node', entry: selection.entry, expose: './provider' });
    });
    it('rejects a missing export, mismatched scope, incomplete config and sensitive identity', async () => {
        await expect(loadDeployedAuthProviders([selection], async () => ({}))).rejects.toThrow('createProviderExtension');
        for (const mutate of [
            item => { item.extension.runtime.driverKey = 'other'; },
            item => { delete item.extension.config.inspect; },
            item => { item.extension.config = { ...item.extension.config, manifest: { ...item.extension.manifest, driverKey: 'other' } }; },
            item => { delete item.fixture.replayInput; },
            item => { item.extension.runtime.complete = async () => ({ connectionId: 'c', issuer: 'fixture', subject: 'test', authenticatedAt: new Date(), evidence: { protocol: 'test', accessToken: 'must-never-escape' } }); },
            item => { item.extension.runtime.complete = async () => ({ connectionId: 'c', issuer: 'fixture', subject: 'test', authenticatedAt: new Date(), evidence: { protocol: 'test' } }); },
        ]) {
            const item = bundle(); mutate(item);
            await expect(loadDeployedAuthProviders([selection], async () => ({ createProviderExtension: () => item }))).rejects.toThrow();
        }
    });
});
