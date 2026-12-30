import { SiteRuntime } from '../../platform/browser';
import type { Bootstrap, NavigationSdk } from '@mosaic-base/shell';

const { renderToStaticMarkup } = require('react-dom/server');

let loadMosaicNavigation: (() => Promise<Pick<NavigationSdk, 'href'>>) | undefined;
jest.mock('../../components/MosaicLink', () => ({
    NavigationProvider: ({ mosaicValue }: { mosaicValue: typeof loadMosaicNavigation }) => {
        loadMosaicNavigation = mosaicValue;
        return null;
    },
}));
jest.mock('@mosaic-base/shell/bootstrap', () => ({
    ...require('../../../../shell/dist/official'),
    createBrowserLocaleHost: () => ({ getLocale: () => 'en-US', subscribe: () => () => {} }),
}), { virtual: true });
jest.mock('@mosaic-base/auth-ui', () => ({ AuthProvider: ({ children }: { children: unknown }) => children }));
jest.mock('next/navigation', () => ({ usePathname: () => '/mall/orders', useSearchParams: () => new URLSearchParams() }));
jest.mock('../../components/Button', () => () => null);

it('resolves modern client links with Core V2 after rolling the navigation MF back to major 1', async () => {
    const bootstrap: Bootstrap = {
        appId: 'store', target: 'browser', shell: 'platform.shell',
        bindings: { 'platform.navigation': 'platform.navigation' },
        modules: { 'platform.navigation': {
            key: 'platform.navigation', target: 'browser', entry: '/mf/manifest.json',
            expose: './navigation', enabled: true, contractMajor: 1,
        } },
    };
    const mount = { kind: 'mount', origin: 'https://store.test', prefix: '/mall', zoneKey: 'shop', contract: 'a'.repeat(64) } as const;
    const restore = global.fetch;
    try {
        global.fetch = jest.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input), mount.origin);
            expect(url.pathname).toBe('/api/public/site-links');
            expect(url.searchParams.get('version')).toBe('2');
            expect(JSON.parse(url.searchParams.get('mount')!)).toEqual(mount);
            expect(JSON.parse(url.searchParams.get('targets')!)).toEqual([
                { kind: 'current', path: '/orders' },
                { kind: 'home' },
            ]);
            return { ok: true, json: async () => ({ code: 200, data: ['https://store.test/mall/orders', 'https://main.test/'] }) } as Response;
        });
        renderToStaticMarkup(<SiteRuntime bootstrap={bootstrap} navigationMount={mount}
            realmKey="test" initialState={{ status: 'anonymous', realmKey: 'test', user: null }}><span>Shop</span></SiteRuntime>);
        expect(loadMosaicNavigation).toBeDefined();
        const navigation = await loadMosaicNavigation!();
        await expect(Promise.all([navigation.href('/orders'), navigation.href('mosaic://')]))
            .resolves.toEqual(['https://store.test/mall/orders', 'https://main.test/']);
    } finally {
        global.fetch = restore;
    }
});
