import { readPortalMount } from '../portal-mount';
import { createPortalLinks, createPublicNavigation } from '../portal-links';

describe('published page URLs', () => {
    const original = global.fetch;
    const reply = (data: unknown[]) => ({ ok: true, json: async () => ({ code: 200, data }) } as Response);
    afterEach(() => { global.fetch = original; });

    it('uses a single public lookup for multiple links and preserves unavailable targets', async () => {
        const result = ['https://host.test/', 'https://help.test/desk/42', null];
        global.fetch = jest.fn(async () => reply(result));
        const paths = ['/', '/support/42', '/missing'];
        expect(await createPortalLinks('https://core.test/api/').urls(paths)).toEqual(result);
        expect(global.fetch).toHaveBeenCalledWith('https://core.test/api/public/site-links?' +
            new URLSearchParams({ paths: JSON.stringify(paths) }), expect.objectContaining({ credentials: 'omit', cache: 'no-store' }));
    });

    it('rejects active schemes, network paths and a different current host', async () => {
        for (const href of ['javascript:alert(1)', '//bad.test/path', 'https://bad.test/path']) {
            global.fetch = jest.fn(async () => reply([href]));
            await expect(createPortalLinks().currentUrl('/support/42', {
                origin: 'https://help.test', prefix: '/desk', original: '/support',
            })).rejects.toThrow('Invalid portal link');
        }
    });
});


it('checks the original article path exactly once under a non-root mount and filters a shadowed detail', async () => {
    const values: Record<string, string> = {
        'x-mosaic-portal-origin': 'https://content.test',
        'x-mosaic-portal-mount': '/read',
        'x-mosaic-portal-zone-prefix': '/blog',
    };
    const mount = readPortalMount({ get: name => values[name] ?? null })!;
    const original = global.fetch;
    try {
        global.fetch = jest.fn(async url => {
            expect(JSON.parse(new URL(String(url)).searchParams.get('paths')!)).toEqual(['/blog/42', '/blog/43']);
            return { ok: true, json: async () => ({ code: 200, data: ['https://content.test/read/42', null] }) } as Response;
        });
        const sdk = createPublicNavigation('https://core.test/api', mount);
        expect(await sdk.hrefs(['/blog/42', '/blog/43', '/other/42'].map(path => mount.localPath(path) ?? ''),
            { local: true })).toEqual(['https://content.test/read/42', null, null]);
    } finally { global.fetch = original; }
});
