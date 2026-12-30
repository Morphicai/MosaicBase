import { MosaicLink } from '../../components/ServerMosaicLink';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('../../platform/server', () => ({ apiBaseUrl: () => 'https://core.test/api' }));
jest.mock('next/headers', () => ({ headers: async () => ({ get: () => null }) }));

it('renders resolved server anchors, preserves ordinary props, and fails closed', async () => {
    const original = global.fetch;
    try {
        global.fetch = jest.fn(async () => ({
            ok: true, json: async () => ({ code: 200, data: ['https://store.test/orders'] }),
        } as Response));
        const anchor = await MosaicLink({ to: 'mosaic://shop/orders', target: '_blank', children: 'Orders' });
        expect(anchor).toMatchObject({ type: 'a', props: { href: 'https://store.test/orders', target: '_blank', children: 'Orders' } });
        expect(await MosaicLink({ to: '/orders' })).toBeNull();
        global.fetch = jest.fn(async () => { throw new Error('offline'); });
        expect(await MosaicLink({ to: 'mosaic://shop/orders' })).toBeNull();
    } finally { global.fetch = original; }
});
