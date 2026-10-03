import type { AuthProviderConnection, AuthProviderDriver, AuthProviderInput, AuthProviderTransaction, VerifiedExternalIdentity } from '../../packages/auth-provider-contract/src';

/** Install this server entry separately from the React entry. Supply a real server-side verifier. */
export function createExampleLoginDriver(verify: (connection: AuthProviderConnection, transaction: AuthProviderTransaction, values: AuthProviderInput) => Promise<VerifiedExternalIdentity>): AuthProviderDriver {
  return {
    driverKey: 'custom-login-example',
    async begin() { return { mode: 'custom-ui', ui: { componentKey: 'example-login' } }; },
    async invoke(connection, transaction, action, values) {
      if (action === 'prepare') return { data: { message: 'Continue with your account credentials' }, state: { prepared: true } };
      if (action !== 'authenticate' || (transaction.context.adapterState as any)?.prepared !== true) throw new Error('Complete the supplier preparation first');
      return { identity: await verify(connection, transaction, values) };
    },
  };
}
