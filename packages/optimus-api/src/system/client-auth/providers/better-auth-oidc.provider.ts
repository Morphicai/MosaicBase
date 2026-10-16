import axios from 'axios';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { AuthProviderConnection, AuthProviderTransaction } from '@mosaic-base/auth-provider-contract';
import { GenericOidcProvider, oidcPublicConfig } from './generic-oidc.provider';
import { betterAuthOrigin } from '../onboarding/better-auth.adapter';

const METHOD_CLAIM = 'https://optimus.local/auth/method';
const REVISION_CLAIM = 'https://optimus.local/auth/method-revision';
export function betterAuthMethodConfig(connection: AuthProviderConnection) {
  const config = oidcPublicConfig(connection); betterAuthOrigin(config.issuer);
  if (typeof connection.publicConfig.authMethod !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(connection.publicConfig.authMethod)) throw Error('Better Auth method is invalid');
  return { ...config, authMethod: connection.publicConfig.authMethod };
}
export class BetterAuthOidcProvider extends GenericOidcProvider {
  readonly driverKey = 'better-auth-oidc';
  async begin(connection: AuthProviderConnection, transaction: AuthProviderTransaction) {
    const config = betterAuthMethodConfig(connection), method = await this.currentMethod(connection);
    const begun = await super.begin(connection, transaction);
    const url = new URL(begun.authorizationUrl!); url.searchParams.set('optimus_method', config.authMethod); url.searchParams.set('prompt', 'login');
    return { ...begun, authorizationUrl: url.toString(), transactionContext: { ...begun.transactionContext, methodKey: config.authMethod, methodRevision: method.revision } };
  }
  protected async validateVerifiedClaims(connection: AuthProviderConnection, transaction: AuthProviderTransaction, claims: Record<string, unknown>) {
    await super.validateVerifiedClaims(connection, transaction, claims);
    const config = betterAuthMethodConfig(connection), current = await this.currentMethod(connection);
    if (transaction.context.methodKey !== config.authMethod || claims[METHOD_CLAIM] !== config.authMethod ||
        claims[REVISION_CLAIM] !== transaction.context.methodRevision || current.revision !== transaction.context.methodRevision) throw new BadRequestException('登录方式或供应商配置已变化，请重新选择');
  }
  private async currentMethod(connection: AuthProviderConnection) {
    const config = betterAuthMethodConfig(connection);
    let response;
    try { response = await axios.get(betterAuthOrigin(config.issuer) + '/auth/methods', { timeout: 5000, maxRedirects: 0, maxContentLength: 65536 }); }
    catch { throw new ServiceUnavailableException('Better Auth 当前无法读取登录方式，请稍后重试'); }
    const method = response.data?.version === 1 && response.data.issuer === config.issuer && response.data.methods?.find(item => item.methodKey === config.authMethod);
    if (!method || typeof method.revision !== 'string' || !method.capabilities?.signIn) throw new BadRequestException('Better Auth 此登录方式尚未开启');
    return method;
  }
}
