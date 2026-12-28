import { normalizePortalOrigin } from '@mosaic-base/common';

export interface PortalMountAddress {
    origin: string;
    prefix: string;
    original: string;
}

/** Generate public page links before rendering. Never send login or payment return URLs. */
export function createPortalLinks(apiBase = '/api') {
    async function urls(paths: readonly string[], current?: PortalMountAddress): Promise<(string | null)[]> {
        if (!paths.length) return [];
        const raw = JSON.stringify(paths);
        if (paths.length > 50 || raw.length > 6000) throw new RangeError('Too many portal links');
        const query = new URLSearchParams({ paths: raw });
        if (current) {
            query.set('origin', current.origin);
            query.set('prefix', current.prefix);
            query.set('original', current.original);
        }
        const response = await fetch(apiBase.replace(/\/$/, '') + '/public/site-links?' + query, {
            cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) throw new Error('Portal links unavailable');
        const body = await response.json();
        if (body?.code !== 200 || !Array.isArray(body.data) || body.data.length !== paths.length)
            throw new Error('Invalid portal link response');
        return body.data.map((value: unknown) => {
            if (value === null) return null;
            if (typeof value === 'string' && !/[\\\x00-\x20\x7f]/.test(value)) {
                if (!current && /^\/(?!\/)/.test(value)) return value;
                const origin = normalizePortalOrigin(value.match(/^https?:\/\/[^/]+/i)?.[0]);
                if (origin && value.startsWith(origin + '/') && (!current || current.origin === origin)) return value;
            }
            throw new Error('Invalid portal link');
        });
    }
    return {
        urls,
        async url(path: string) { return (await urls([path]))[0]; },
        async currentUrl(path: string, mount: PortalMountAddress) { return (await urls([path], mount))[0]; },
    };
}
