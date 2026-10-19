import { ServiceProbeService } from './service-probe.service';

test('probes authenticate the Internal Gateway only, keep credentials off direct infrastructure requests and refuse redirects', async () => {
    const previous = global.fetch;
    process.env.OPTIMUS_INTERNAL_CALL_SECRET = 'owned-internal-fixture';
    process.env.GATEWAY_PUBLIC_ORIGIN = 'http://gateway-fixture:8084';
    process.env.OPTIMUS_API_BASE_URL = 'http://own-core-fixture:8084/api';
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    global.fetch = fetcher;
    try {
        const service = new ServiceProbeService({ list: async () => [
            { key: 'scoped', scope: 'scoped', baseUrl: 'http://business-fixture:8186', metricsPath: '/metrics-lite' },
            { key: 'infrastructure', baseUrl: 'http://infrastructure-fixture:8080' },
            { key: 'optimus-api', baseUrl: 'http://own-core-fixture:8084/api' },
            { key: 'optimus-api', baseUrl: 'http://unrelated-fixture:8084/api' },
        ] } as any);
        await service.probeAll();
        expect(service.getStatus().every(status => status.ok)).toBe(true);
        for (const [url, options] of fetcher.mock.calls) {
            expect(options.redirect).toBe('error');
            expect(options.headers).toEqual(url.startsWith('http://gateway-fixture:8084/') || url.startsWith('http://own-core-fixture:8084/api/') ? { 'X-Optimus-Internal-Secret': 'owned-internal-fixture' } : undefined);
        }
    } finally { global.fetch = previous; delete process.env.OPTIMUS_INTERNAL_CALL_SECRET; delete process.env.GATEWAY_PUBLIC_ORIGIN; delete process.env.OPTIMUS_API_BASE_URL; }
});
