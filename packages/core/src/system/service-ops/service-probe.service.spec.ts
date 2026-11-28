import { ServiceProbeService } from './service-probe.service';
import { builtinCoreServices } from './builtin-services.config';
import { createServer } from 'node:http';

test('checks the application once when its declaration generated separate Gateway entries', async () => {
    const paths: string[] = [];
    const server = createServer((request, response) => {
        paths.push(request.url);
        response.end('ok');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = 'http://127.0.0.1:' + (server.address() as import('node:net').AddressInfo).port;
    try {
        const service = new ServiceProbeService({ list: async () => [
            { id: 5, key: 'notes', baseUrl, healthPath: '/ready' },
            { key: 'page', baseUrl, declarationOwnerId: 5, pathPattern: '/notes/*' },
            { key: 'api', baseUrl, declarationOwnerId: 5, scope: 'notes' },
        ] } as any);
        await service.probeAll();
        expect(paths).toEqual(['/ready']);
        expect(service.getStatus()).toMatchObject([{ key: 'notes', ok: true }]);
    } finally {
        await new Promise<void>(resolve => server.close(() => resolve()));
    }
});

test('Portal stays healthy when its content root redirects to a language but its private infrastructure endpoint is available',async()=>{
    const paths:string[]=[];
    const server=createServer((request,response)=>{
        paths.push(request.url);
        if(request.url==='/api/health'){response.writeHead(200,{'Content-Type':'application/json'});return response.end('{"status":"ok"}');}
        response.writeHead(307,{Location:'/en-US'});response.end();
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    process.env.MOSAIC_PORTAL_BASE_URL='http://127.0.0.1:'+(server.address() as any).port;
    try{
        const portal=builtinCoreServices().find(service=>service.key==='mosaic-portal');
        const service=new ServiceProbeService({list:async()=>[portal]} as any);await service.probeAll();
        expect(service.getStatus()[0].ok).toBe(true);expect(paths).toEqual(['/api/health']);
    }finally{delete process.env.MOSAIC_PORTAL_BASE_URL;await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('probes authenticate the Internal Gateway only, keep credentials off direct infrastructure requests and refuse redirects', async () => {
    const previous = global.fetch;
    process.env.MOSAIC_INTERNAL_CALL_SECRET = 'owned-internal-fixture';
    process.env.GATEWAY_PUBLIC_ORIGIN = 'http://gateway-fixture:8084';
    process.env.MOSAIC_API_URL = 'http://own-core-fixture:8084/api';
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    global.fetch = fetcher;
    try {
        const service = new ServiceProbeService({ list: async () => [
            { key: 'scoped', scope: 'scoped', baseUrl: 'http://business-fixture:8186', metricsPath: '/metrics-lite' },
            { key: 'infrastructure', baseUrl: 'http://infrastructure-fixture:8080' },
            { key: 'mosaic-core', baseUrl: 'http://own-core-fixture:8084/api' },
            { key: 'mosaic-core', baseUrl: 'http://unrelated-fixture:8084/api' },
        ] } as any);
        await service.probeAll();
        expect(service.getStatus().every(status => status.ok)).toBe(true);
        for (const [url, options] of fetcher.mock.calls) {
            expect(options.redirect).toBe('error');
            expect(options.headers).toEqual(url.startsWith('http://gateway-fixture:8084/') || url.startsWith('http://own-core-fixture:8084/api/') ? { 'X-Mosaic-Internal-Secret': 'owned-internal-fixture' } : undefined);
        }
    } finally { global.fetch = previous; delete process.env.MOSAIC_INTERNAL_CALL_SECRET; delete process.env.GATEWAY_PUBLIC_ORIGIN; delete process.env.MOSAIC_API_URL; }
});
