const referencePrefix = {
    target: { 'access-token': 'onboarding/CREDENTIAL_' },
    repository: { 'access-token': 'onboarding/TOKEN_', 'private-key': 'github-apps/PRIVATE_',
        'client-secret': 'github-apps/CLIENT_SECRET_', 'webhook-secret': 'github-apps/WEBHOOK_' },
};

// The connection-detail DTO deliberately exposes its instance URL and operator
// IDs to authorized callers. Never grant the same exception to nested payloads
// or other tools; the caller still scans each value for known secrets.
export function safeConnectionDetailField(tool, path, key, value) {
    if (tool !== 'deploy_get_repository_connection' || path.length !== 0) return false;
    if (key === 'operatorIds') return Array.isArray(value)
        && value.length <= 100 && value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 64);
    if (key !== 'baseUrl' || typeof value !== 'string') return false;
    const url = URL.parse(value);
    return Boolean(url && ['http:', 'https:'].includes(url.protocol)
        && !url.username && !url.password && !url.search && !url.hash);
}

export function scanSetupReceipts({ credentials, ...result }, scan) {
    if (!Array.isArray(credentials) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(result.flowId))
        throw new Error('Invalid setup credential receipt');
    const suffix = result.flowId.replaceAll('-', '').toUpperCase();
    for (const receipt of credentials) {
        const { kind, state, storedAt, secretRef, ...extra } = receipt;
        const prefixes = Object.hasOwn(referencePrefix, result.resourceType) && referencePrefix[result.resourceType];
        const prefix = prefixes && Object.hasOwn(prefixes, kind) && prefixes[kind];
        if (!prefix || secretRef !== prefix + suffix || !['stored', 'revoked'].includes(state)
            || typeof storedAt !== 'string' || !Number.isFinite(Date.parse(storedAt)) || Object.keys(extra).length)
            throw new Error('Invalid setup credential receipt');
        scan(secretRef, true);
        scan({ kind, state, storedAt });
    }
    scan(result);
}
