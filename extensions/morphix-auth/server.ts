import type {
  AuthProviderConnection,
  AuthProviderDriver,
  AuthProviderTransaction,
  VerifiedExternalIdentity,
} from '../../packages/auth-provider-contract/src';

export interface MorphixLoginConfig {
  enabled: boolean;
  applicationKey: string;
  realmKey: string;
  connectionKey: string;
  site: string;
  audience: string;
  issuer: string;
  mfCapability?: string;
  mfExpose?: string;
}

export interface MorphixBinding {
  transactionId: string;
  site: string;
  realm: string;
  connection: string;
  audience: string;
}

export interface MorphixRedemption extends MorphixBinding {
  challengeId: string;
}

type Start = (binding: MorphixBinding, expiresInSeconds: number) => Promise<string>;

// A deployment must supply an authenticated, single-use server-side redemption client.
type Redeem = (request: MorphixRedemption) => Promise<Pick<VerifiedExternalIdentity,
  'issuer' | 'subject' | 'authenticatedAt' | 'expiresAt'>>;

export function createMorphixLoginDriver(config: MorphixLoginConfig, redeem: Redeem, start: Start): AuthProviderDriver {
  function checkScope(connection: AuthProviderConnection, transaction: AuthProviderTransaction) {
    if (config.enabled !== true || !config.site || !config.audience || !config.issuer ||
        !config.connectionKey || !config.applicationKey || !config.realmKey ||
        connection.driverKey !== 'morphix' || transaction.driverKey !== connection.driverKey ||
        connection.connectionKey !== config.connectionKey || transaction.connectionId !== connection.connectionId ||
        transaction.realmKey !== config.realmKey || transaction.context.applicationKey !== config.applicationKey ||
        transaction.context.operation !== 'signIn' || !transaction.transactionId ||
        !(transaction.expiresAt.getTime() > Date.now())) {
      throw new Error('Morphix login unavailable for this transaction');
    }
  }

  return {
    driverKey: 'morphix',
    async begin(connection, transaction) {
      checkScope(connection, transaction);
      return {
        mode: 'custom-ui',
        ui: {
          componentKey: 'morphix-login',
          ...(config.mfCapability ? { mfCapability: config.mfCapability, mfExpose: config.mfExpose || './AuthDialog' } : {}),
        },
      };
    },
    async invoke(connection, transaction, action, values) {
      checkScope(connection, transaction);
      const binding: MorphixBinding = {
        transactionId: transaction.transactionId,
        site: config.site,
        realm: transaction.realmKey,
        connection: connection.connectionKey,
        audience: config.audience,
      };
      const previous = transaction.context.adapterState as { challengeId: string; expiresAt: number } | undefined;
      if (action === 'prepare') {
        if (Object.keys(values).length) throw new Error('Unexpected prepare input');
        const now = Date.now();
        if (previous && previous.expiresAt > now) return { data: { challengeId: previous.challengeId } };
        const expiresInSeconds = Math.min(300, Math.floor((transaction.expiresAt.getTime() - now) / 1000));
        if (expiresInSeconds < 1) throw new Error('Morphix transaction expiring');
        const challengeId = await start(binding, expiresInSeconds);
        checkScope(connection, transaction);
        const expiresAt = now + expiresInSeconds * 1000;
        if (typeof challengeId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challengeId) || expiresAt <= Date.now()) {
          throw new Error('Invalid Morphix challenge response');
        }
        return { data: { challengeId }, state: { challengeId, expiresAt } };
      }
      const { challengeId } = values;
      if (action !== 'authenticate' || Object.keys(values).length !== 1 || !previous ||
          previous.expiresAt <= Date.now() || typeof challengeId !== 'string' || challengeId !== previous.challengeId) {
        throw new Error('Invalid Morphix login challenge');
      }
      const result = await redeem({ ...binding, challengeId });
      checkScope(connection, transaction);
      if (result.issuer !== config.issuer || typeof result.subject !== 'string' || !result.subject.trim() ||
          !Number.isFinite(result.authenticatedAt.getTime()) ||
          (result.expiresAt !== undefined && !(result.expiresAt.getTime() > Date.now()))) {
        throw new Error('Invalid Morphix identity');
      }
      const identity: VerifiedExternalIdentity = {
        connectionId: connection.connectionId,
        issuer: result.issuer,
        subject: result.subject,
        authenticatedAt: result.authenticatedAt,
        ...(result.expiresAt && { expiresAt: result.expiresAt }),
        evidence: { protocol: 'morphix-login-challenge' },
      };
      return { identity };
    },
  };
}
