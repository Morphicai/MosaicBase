export function workspaceTransport(entryKey: string, scope: string, upstreamPrefix: "api" | "v1" = "api") {
    const root = `/admin/${scope}/api/`;
    return (target: string, options?: RequestInit) => {
        const url = new URL(target);
        if (url.origin !== window.location.origin || !url.pathname.startsWith(root)) {
            throw new Error("Unknown workspace API");
        }
        return fetch(`/api/workspaces/${entryKey}/${upstreamPrefix}/${url.pathname.slice(root.length)}${url.search}`, options);
    };
}
