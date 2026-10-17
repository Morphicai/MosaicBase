// TEST UPSTREAM ONLY. Never deployed by default; it is not a real identity supplier.
const { createHmac, timingSafeEqual, randomUUID } = require('node:crypto');
exports.createProviderExtension = () => {
  const key = process.env.MOSAIC_TEST_AUTH_PROOF_KEY;
  if (!key || key.length < 32) throw new Error('Test proof signer is not configured');
  const consumed = new Set();
  function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return body + '.' + createHmac('sha256', key).update(body).digest('base64url');
  }
  const runtime = {
    driverKey: 'mf-fixture',
    async begin() { return { mode: 'form', form }; },
    async complete(connection, transaction, input) {
      const proof = input.proof;
      if (typeof proof !== 'string') throw new Error('Test proof required');
      const [body, signature, extra] = proof.split('.');
      const expected = createHmac('sha256', key).update(body || '').digest();
      const received = Buffer.from(signature || '', 'base64url');
      if (extra || received.length !== expected.length || !timingSafeEqual(received, expected)) throw new Error('Test proof rejected');
      const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
      if (transaction.expiresAt.getTime() <= Date.now() || payload.expiresAt <= Date.now() || payload.transactionId !== transaction.transactionId ||
          payload.connectionId !== connection.connectionId || typeof payload.subject !== 'string' || !payload.subject || consumed.has(payload.nonce)) throw new Error('Test proof rejected');
      consumed.add(payload.nonce);
      if (payload.sensitive) return { connectionId: connection.connectionId, issuer: 'urn:mosaic:mf-test', subject: payload.subject,
        authenticatedAt: new Date(), evidence: { protocol: 'fixture', accessToken: 'must-never-escape' } };
      return { connectionId: connection.connectionId, issuer: 'urn:mosaic:mf-test', subject: payload.subject,
        authenticatedAt: new Date(), evidence: { protocol: 'fixture-signed-proof' } };
    },
  };
  const manifest = { providerKind: 'mf-fixture', driverKey: 'mf-fixture', displayName: 'Controlled MF test provider', sourceKind: 'direct',
    contractVersion: '1.0.0', capabilities: ['manual'], manualPublicFields: [], runtimeSecretFields: [], provisioningCredentialFields: [],
    runtimeMethods: { signed: { driverKey: 'mf-fixture', methodKind: 'mf-fixture', mode: 'form' } } };
  const config = {
    manifest,
    validateManual: () => ({ valid: true, errors: [] }), normalizeManual: () => ({ publicConfig: {} }),
    checkRuntime: () => ({ configuration: 'passed' }),
    describeMethod: (_context, method) => method === 'signed' ? manifest.runtimeMethods.signed : null,
    describePublicMethod: () => ({ kind: 'mf-fixture', slug: 'key', name: 'Signed test proof', icon: 'key', mode: 'form', form }),
    async inspect(context) { return { providerKind: 'mf-fixture', scope: { key: context.integrationKey }, connectionStatus: 'ready',
      observedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60000).toISOString(), configRevision: context.configRevision,
      coverage: { complete: true, description: 'Local test upstream only' }, methods: [{ methodKey: 'signed', kind: 'mf-fixture', slug: 'key', name: 'Signed test proof', icon: 'key', mode: 'form', upstreamState: 'enabled', configuration: 'passed', listed: true, capabilities: { signIn: true, signUp: false, recovery: false } }], issues: [], actions: [] }; },
  };
  const connection = { connectionId: 'conformance', connectionKey: 'conformance', driverKey: 'mf-fixture', publicConfig: {} };
  const transaction = { transactionId: 'conformance', realmKey: 'conformance', connectionId: 'conformance', driverKey: 'mf-fixture', createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), context: {} };
  const proof = sign({ transactionId: transaction.transactionId, connectionId: connection.connectionId, subject: 'conformance', expiresAt: Date.now() + 60000, nonce: randomUUID() });
  const expiredProof = sign({ transactionId: transaction.transactionId, connectionId: connection.connectionId, subject: 'conformance', expiresAt: Date.now() + 60000, nonce: randomUUID() });
  return { extension: { manifest, runtime, config, conformance: {} }, fixture: { connection, transaction, successInput: { proof }, expiredInput: { proof: expiredProof }, replayInput: { proof } } };
};
const form = { version: 1, fields: [{ id: 'proof', type: 'text', label: 'Signed fixture proof', required: true, secret: true }] };
