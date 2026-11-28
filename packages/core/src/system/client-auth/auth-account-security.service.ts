import { Injectable } from '@nestjs/common';
import { AuthConnectionEntity } from './entities/auth-connection.entity';
import { AuthProviderRegistry } from './providers/auth-provider-registry.service';
import { AuthProviderSourceService } from './auth-provider-source.service';
export interface ProviderAccountSecurity { subject: string; version: string; }
@Injectable()
export class AuthAccountSecurityService {
  constructor(private readonly registry: AuthProviderRegistry, private readonly sources: AuthProviderSourceService) {}
  async verify(connection: AuthConnectionEntity, expected?: ProviderAccountSecurity, requireLinkEligibility = false): Promise<boolean> {
      const driver = this.registry.get(connection.driverKey);
      if (!driver.readAccountSecurityState) return expected === undefined;
      const source = await this.sources.resolve(connection, { existingSession: true });
      if (driver.supportsAccountSecurity && !driver.supportsAccountSecurity(source)) return expected === undefined;
      if (!expected || typeof expected.subject !== 'string' || !expected.subject || typeof expected.version !== 'string' || !expected.version) return false;
      const current = await driver.readAccountSecurityState(source, expected.subject);
      return current.version === expected.version && (!requireLinkEligibility || (current as any).autoLinkEligible === true);

  }
}
