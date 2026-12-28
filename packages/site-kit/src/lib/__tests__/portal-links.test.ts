import { createPortalLinks } from '../portal-links';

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
