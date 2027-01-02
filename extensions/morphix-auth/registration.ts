import type { ProviderConfigAdapter, ProviderExtension, ProviderPublicMethod } from '../../packages/auth-provider-contract/src';
import { createMorphixLoginDriver } from './server';
import { createMorphixLoginTransport } from './transport';

function createPublicMethod(mfCapability?: string, mfExpose?: string): ProviderPublicMethod {
  return {
    kind: 'morphix', slug: 'morphix', name: 'Morphix', icon: 'custom',
    mode: 'custom-ui',
    ui: {
      componentKey: 'morphix-login',
      ...(mfCapability ? { mfCapability, mfExpose: mfExpose || './AuthDialog' } : {}),
    },
  };
}

function createConfigAdapter(connectionKey: string, mfCapability?: string, mfExpose?: string): ProviderConfigAdapter {
  const method = createPublicMethod(mfCapability, mfExpose);
  function normalize(input: Record<string, unknown>) {
    if (Object.keys(input).length) throw new Error('Morphix login settings are deployment controlled');
    return { publicConfig: {} };
  }
  return {
    manifest: {
      providerKind: 'morphix', displayName: 'Morphix', driverKey: 'morphix', contractVersion: '1.0.0',
      sourceKind: 'direct', capabilities: ['manual'],
      runtimeMethods: { morphix: { driverKey: 'morphix', methodKind: 'morphix', mode: 'custom-ui' } },
      manualPublicFields: [], runtimeSecretFields: [], provisioningCredentialFields: [],
    },
    validateManual(input) {
      const errors = Object.keys(input).map(field => ({ field, message: 'Deployment controlled' }));
      return { valid: errors.length === 0, errors };
    },
    normalizeManual: normalize,
    async inspect(context) {
      normalize(context.publicConfig);
      const now = Date.now();
      return {
        providerKind: 'morphix', scope: { key: connectionKey }, connectionStatus: 'ready',
        observedAt: new Date(now).toISOString(), validUntil: new Date(now + 60000).toISOString(),
        configRevision: context.configRevision, coverage: { complete: true, description: 'Deployment configuration only' },
        methods: [{ ...method, methodKey: 'morphix', configuration: 'passed', listed: true, upstreamState: 'unknown',
          capabilities: { signIn: true, signUp: false, recovery: false } }],
        issues: [], actions: [],
      };
    },
    describeMethod(_, key) {
      return key === 'morphix' ? { driverKey: 'morphix', methodKind: 'morphix', mode: 'custom-ui', publicConfig: {} } : null;
    },
    checkRuntime(connection) {
      return { configuration: connection.driverKey === 'morphix' && connection.connectionKey === connectionKey &&
        !Object.keys(connection.publicConfig).length ? 'passed' : 'needs_setup' };
    },
    describePublicMethod(connection, publication) {
      return publication.kind === 'morphix' && this.checkRuntime!(connection).configuration === 'passed' ? method : null;
    },
  };
}

export function createDevExtension(env: NodeJS.ProcessEnv): ProviderExtension {
  const site = 'https://cms.dev.morphix.app';
  const { MORPHIX_MOSAIC_LOGIN_CONNECTION: connectionKey, MORPHIX_MOSAIC_LOGIN_AUDIENCE: audience,
    MORPHIX_MOSAIC_LOGIN_SECRET: serviceSecret, MORPHIX_MOSAIC_LOGIN_ISSUER: issuer,
    MORPHIX_MOSAIC_LOGIN_API: origin,
    MORPHIX_MOSAIC_LOGIN_MF_CAPABILITY: mfCapability,
    MORPHIX_MOSAIC_LOGIN_MF_EXPOSE: mfExpose } = env;
  if (env.MORPHIX_MOSAIC_LOGIN_ENABLED !== '1' || env.MOSAIC_PORTAL_PUBLIC_URL !== site ||
      env.MORPHIX_MOSAIC_LOGIN_CENTER !== site || !env.MOSAIC_PORTAL_ROUTING_SECRET || env.COOKIE_DOMAIN ||
      !connectionKey || !audience || !serviceSecret || !issuer || !origin) {
    throw new Error('Invalid Morphix Dev login deployment');
  }
  const { redeem, start } = createMorphixLoginTransport({ origin, issuer, serviceSecret });
  const config = createConfigAdapter(connectionKey, mfCapability, mfExpose);
  const runtime = createMorphixLoginDriver({
    enabled: true, applicationKey: 'client-app', realmKey: 'default-client', connectionKey, site, audience, issuer, mfCapability, mfExpose,
  }, redeem, start);
  return { manifest: config.manifest, config, runtime, conformance: {} };
}
