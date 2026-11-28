export interface DeployedAuthMf {
    providerKind: string;
    driverKey: string;
    entry: string;
    expose: string;
}

/** Deployment input only. No Connection or general MF-management row is consulted. */
export function configuredAuthMf(): DeployedAuthMf[] {
    const raw = process.env.MOSAIC_AUTH_PROVIDER_MF;
    if (!raw) return [];
    let values: unknown;
    try { values = JSON.parse(raw); } catch { throw new Error('MOSAIC_AUTH_PROVIDER_MF must be a JSON array'); }
    if (!Array.isArray(values) || values.length > 16) throw new Error('Invalid deployed Auth MF list');
    const providers = new Set<string>(), drivers = new Set<string>();
    return values.map(value => {
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['providerKind', 'driverKey', 'entry', 'expose'].includes(key)) ||
            typeof value.providerKind !== 'string' || typeof value.driverKey !== 'string' ||
            !/^[a-z][a-z0-9-]{0,63}$/.test(value.providerKind) || !/^[a-z][a-z0-9-]{0,63}$/.test(value.driverKey) ||
            typeof value.entry !== 'string' || typeof value.expose !== 'string' || !/^\.\/[a-zA-Z0-9_./-]+$/.test(value.expose)) throw new Error('Invalid deployed Auth MF selection');
        let url: URL;
        try { url = new URL(value.entry); } catch { throw new Error('Invalid deployed Auth MF entry'); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Auth MF entry must be a credential-free HTTP(S) URL');
        if (providers.has(value.providerKind) || drivers.has(value.driverKey)) throw new Error('Duplicate deployed Auth MF selection');
        providers.add(value.providerKind); drivers.add(value.driverKey);
        return { providerKind: value.providerKind, driverKey: value.driverKey, entry: url.href, expose: value.expose };
    });
}
