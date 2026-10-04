import { Injectable, Logger, OnApplicationBootstrap, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthProviderIntegrationService } from './auth-provider-integration.service';
import { AuthProviderIntegrationEntity } from './auth-provider-integration.entity';
import { AuthRealmEntity } from '../entities/auth-realm.entity';
import { AuthRealmConnectionEntity } from '../entities/auth-realm-connection.entity';
import { AuthConnectionEntity } from '../entities/auth-connection.entity';
import { AuthControlPlaneService } from '../auth-control-plane.service';
import { AuthCredentialService } from '../auth-credential.service';
import { DEFAULT_CLIENT_AUTH_REALM_KEY } from '../../../shared/database/auth-bootstrap-definition';
import { betterAuthOrigin } from './better-auth.adapter';

/** Opt-in deployment pairing. Platform-owned defaults contain no embedded supplier credentials. */
@Injectable()
export class DefaultBetterAuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DefaultBetterAuthService.name);
  private pending: Promise<Record<string, unknown>> | null = null;
  constructor(private readonly config: ConfigService, private readonly managed: AuthProviderIntegrationService,
    private readonly control: AuthControlPlaneService, private readonly credentials: AuthCredentialService,
    @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
    @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
    @InjectRepository(AuthRealmConnectionEntity) private readonly bindings: Repository<AuthRealmConnectionEntity>,
    @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>) {}
  async onApplicationBootstrap() {
    if (!this.config.get('AUTH_DEFAULT_BETTER_AUTH_URL')) return;
    try { await this.ensure(false); } catch { this.logger.warn('默认 Better Auth 尚未就绪，可在认证后台重新接入'); }
  }
  async ensure(makeDefault = false, actorId?: string): Promise<Record<string, unknown>> {
    if (this.pending) return this.pending;
    const operation = this.initialize(makeDefault, actorId).finally(() => { if (this.pending === operation) this.pending = null; });
    this.pending = operation; return operation;
  }
  private async initialize(makeDefault: boolean, actorId?: string) {
    const serviceUrl = this.config.get<string>('AUTH_DEFAULT_BETTER_AUTH_URL'), clientId = this.config.get<string>('AUTH_DEFAULT_BETTER_AUTH_CLIENT_ID');
    const clientSecret = this.config.get<string>('AUTH_DEFAULT_BETTER_AUTH_CLIENT_SECRET'), managementKey = this.config.get<string>('AUTH_DEFAULT_BETTER_AUTH_MANAGEMENT_KEY');
    if (!serviceUrl || !clientId || !clientSecret || !managementKey) throw new BadRequestException('请通过服务端部署配置配对默认 Better Auth');
    const realm = await this.realms.findOne({ where: { realmKey: DEFAULT_CLIENT_AUTH_REALM_KEY, enabled: true } });
    if (!realm) return { ready: false, reason: 'default_realm_not_initialized' };
    const issuer = new URL('/api/auth', serviceUrl).toString();
    betterAuthOrigin(issuer);
    if (process.env.NODE_ENV === 'production' && !this.config.get('AUTH_PUBLIC_ORIGIN')) throw new BadRequestException('生产部署需要 AUTH_PUBLIC_ORIGIN');
    const key = this.config.get<string>('AUTH_DEFAULT_BETTER_AUTH_SOURCE_KEY') || 'better-auth-default';
    let source = await this.integrations.findOne({ where: { integrationKey: key } });
    if (source && (source.providerKind !== 'better-auth' || source.publicConfig?.issuer !== issuer || source.publicConfig?.clientId !== clientId)) throw new BadRequestException('默认来源与部署配置不匹配，请明确配置正确来源');
    if (!source) {
      await this.managed.createIntegration({ integrationKey: key, displayName: 'Better Auth', providerKind: 'better-auth', publicConfig: { issuer, clientId,
        redirectUri: this.config.get<string>('AUTH_PUBLIC_ORIGIN') ? new URL('/api/auth/callback', this.config.get('AUTH_PUBLIC_ORIGIN')).toString() : 'http://localhost:8084/api/auth/callback', scope: 'openid profile email', prompt: 'login' },
        runtimeSecret: { clientSecret, managementKey } }, actorId);
      source = await this.integrations.findOneOrFail({ where: { integrationKey: key } });
    } else {
      const existing = source.credentialRef ? await this.credentials.resolve(source.credentialRef) : {};
      const update: { runtimeSecret?: Record<string, string>; publicConfig?: Record<string, unknown> } = {};
      if (existing.clientSecret !== clientSecret || existing.managementKey !== managementKey) update.runtimeSecret = { clientSecret, managementKey };
      if (source.publicConfig.prompt !== 'login') update.publicConfig = { ...source.publicConfig, prompt: 'login' };
      if (Object.keys(update).length) await this.managed.configureIntegration(key, update, actorId);
    }
    if (!source.enabled) return { ready: false, sourceKey: key, reason: 'source_disabled_by_administrator' };
    const inspection = await this.managed.inspection(key, true, actorId);
    if (inspection.connectionStatus !== 'ready') return { ready: false, sourceKey: key, reason: 'supplier_check_not_ready' };
    await this.managed.readSettings(key); // The local managed supplier must be explicitly paired before publication.
    const imported = await this.managed.importMethod(key, 'hosted-login', {}, actorId);
    const connection = await this.connections.findOneOrFail({ where: { connectionKey: imported.connectionKey } });
    let binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId } });
    const currentDefault = await this.bindings.findOne({ where: { realmId: realm.realmId, isDefault: true, enabled: true } });
    if (!binding) {
      await this.control.bindConnection(realm.realmKey, { connectionId: String(connection.connectionId), enabled: true, isDefault: makeDefault || !currentDefault, displayOrder: 0 }, actorId);
    } else if (makeDefault) {
      await this.control.updateBinding(realm.realmKey, connection.connectionKey, { enabled: true, isDefault: true }, actorId);
    }
    binding = await this.bindings.findOneOrFail({ where: { realmId: realm.realmId, connectionId: connection.connectionId } });
    return { ready: binding.enabled, sourceKey: key, connectionKey: connection.connectionKey, realmKey: realm.realmKey, isDefault: binding.isDefault };
  }
}
