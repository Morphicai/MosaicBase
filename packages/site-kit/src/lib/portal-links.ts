import { rebasePortalPath } from '@mosaic-base/common';
import { createPublicNavigation } from '@mosaic-base/shell/navigation';
import type { PortalMountAddress } from '@mosaic-base/shell';
export type { PortalMountAddress } from '@mosaic-base/shell';
export { createPublicNavigation };

/** Compatibility for callers that supply a full logical path even on a local mount. */
export function createPortalLinks(apiBase = '/api') {
    const global = createPublicNavigation(apiBase);
    async function urls(paths: readonly string[], mount?: PortalMountAddress) {
        if (!mount) return global.hrefs(paths);
        const sdk = createPublicNavigation(apiBase, mount);
        return Promise.all(paths.map(path => {
            const local = rebasePortalPath(path, mount.original, '/');
            return local ? sdk.href(local, { local: true }) : null;
        }));
    }
    return {
        urls,
        url: global.href,
        async currentUrl(path: string, mount: PortalMountAddress) { return (await urls([path], mount))[0]; },
    };
}
