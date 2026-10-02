import { SupabaseGoogleProvider } from "./providers/supabase-google.provider";
import { AuthProviderSourceService } from "./auth-provider-source.service";
import { forwardRef, Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthCredentialController } from "./auth-credential.controller";
import { AuthCredentialService } from "./auth-credential.service";
import { AuthStateStoreService } from "./auth-state-store.service";
import { AccountIdentifierClaimController } from "./account-identifier-claim.controller";
import { AccountIdentifierClaimService } from "./account-identifier-claim.service";
import { CONTACT_VERIFICATION_SENDER } from "./contact-verification.sender";
import { SmtpContactVerificationSender } from "./smtp-contact-verification.sender";
import { AuthCredentialEntity } from "./entities/auth-credential.entity";
import { AuthAccountIdentifierEntity } from "./entities/auth-account-identifier.entity";
import { AuthCanonicalIdentityEntity } from "./entities/auth-canonical-identity.entity";
import { AuthIdentifierAuditEntity } from "./entities/auth-identifier-audit.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "./entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "./entities/auth-local-credential.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthSessionEntity } from "./entities/auth-session.entity";
import { AuthTransactionEntity } from "./entities/auth-transaction.entity";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";
import { ClientIdentityDirectoryService } from "./client-identity-directory.service";
import { ClientSessionService } from "./client-session.service";
import { AuthControlPlaneController } from "./auth-control-plane.controller";
import { AuthControlPlaneService } from "./auth-control-plane.service";
import { AuthProviderRegistry } from "./providers/auth-provider-registry.service";
import { AuthProviderRuntimeService } from "./providers/auth-provider-runtime.service";
import { GenericOidcProvider } from "./providers/generic-oidc.provider";
import { LocalPasswordIdentityStore } from "./providers/local-password-identity.store";
import { LocalPasswordEnrollmentService } from "./providers/local-password-enrollment.service";
import { LocalPasswordDriver } from "./providers/local-password.provider";
import { JwksResolver } from "./providers/jwt-verifier";
import { SupabaseJwksProvider } from "./providers/supabase.provider";
import { WeChatMiniProvider, WeChatWebProvider } from "./providers/wechat.provider";
import { AuthProviderController } from "./auth-provider.controller";
import { RemoteProviderDriver } from "./providers/remote-provider";
import { SMS_SENDER, UnconfiguredSmsSender } from "./providers/sms-sender";
import { AuthModule } from "../auth/auth.module";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { ProviderOnboardingRegistry } from "./onboarding/provider-onboarding.registry";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "./onboarding/auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "./onboarding/auth-onboarding-plan.entity";
import { AuthOnboardingController, SupabaseManagementOAuthCallbackController } from "./onboarding/auth-onboarding.controller";
import { UserEntity } from "../user/user.entity";
import { AuthOnboardingService } from "./onboarding/auth-onboarding.service";
import { AuthManagedDiscoveryService } from "./onboarding/auth-managed-discovery.service";
import { ProviderProbeRegistry } from "./onboarding/provider-probe.registry";
import { SupabaseRuntimeSettingsProbe } from "./onboarding/supabase-runtime-settings.probe";
import { SupabaseManagementOAuthService } from "./onboarding/supabase-management-oauth.service";
import { SupabaseManagementAdapter } from "./onboarding/supabase-management.adapter";
import { Auth0ManagementAdapter } from "./onboarding/auth0-management.adapter";
import { ProviderManagementRegistry } from "./onboarding/provider-management.registry";
import { ProviderSettingsService } from "./onboarding/provider-settings.service";

@Module({
    imports: [ConfigModule, forwardRef(() => AuthModule), JwtModule.registerAsync({
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
            secret: config.get("CLIENT_USER_JWT_SECRET", "default-client-jwt-secret"),
        }),
    }), TypeOrmModule.forFeature([
        AuthAccountIdentifierEntity,
        AuthCanonicalIdentityEntity,
        AuthIdentifierAuditEntity,
        AuthCredentialEntity,
        AuthConnectionEntity,
        AuthExternalIdentityEntity,
        AuthIdentityDomainEntity,
        AuthLocalCredentialEntity,
        AuthRealmEntity,
        AuthRealmConnectionEntity,
        AuthSessionEntity,
        AuthTransactionEntity,
        ClientUserEntity,
        UserEntity,
        ServiceRegistryEntity,
        AuthProviderIntegrationEntity,
        AuthOnboardingRunEntity,
        AuthOnboardingPlanEntity,
    ])],
    controllers: [AuthCredentialController, AuthControlPlaneController, AuthProviderController, AuthOnboardingController, SupabaseManagementOAuthCallbackController, AccountIdentifierClaimController],
    providers: [
        AuthCredentialService,
        AuthStateStoreService,
        AccountIdentifierClaimService,
        { provide: CONTACT_VERIFICATION_SENDER, useClass: SmtpContactVerificationSender },
        ClientIdentityDirectoryService,
        ClientSessionService,
        AuthControlPlaneService,
        JwksResolver,
        GenericOidcProvider,
        LocalPasswordIdentityStore,
        LocalPasswordEnrollmentService,
        LocalPasswordDriver,
        SupabaseJwksProvider,
        SupabaseGoogleProvider,
        WeChatWebProvider,
        WeChatMiniProvider,
        RemoteProviderDriver,
        { provide: SMS_SENDER, useClass: UnconfiguredSmsSender },
        {
            provide: AuthProviderRegistry,
            inject: [GenericOidcProvider, LocalPasswordDriver, SupabaseJwksProvider, WeChatWebProvider, WeChatMiniProvider, RemoteProviderDriver, SupabaseGoogleProvider],
            useFactory: (oidc: GenericOidcProvider, localPassword: LocalPasswordDriver, supabase: SupabaseJwksProvider, wechatWeb: WeChatWebProvider, wechatMini: WeChatMiniProvider, remote: RemoteProviderDriver, supabaseGoogle: SupabaseGoogleProvider) => {
                const registry = new AuthProviderRegistry();
                registry.initialize([oidc, localPassword, supabase, wechatWeb, wechatMini, remote, supabaseGoogle]);
                return registry;
            },
        },
        AuthProviderRuntimeService,
        AuthProviderSourceService,
        ProviderOnboardingRegistry,
        {
            provide: ProviderProbeRegistry,
            inject: [SupabaseRuntimeSettingsProbe],
            useFactory: (supabase: SupabaseRuntimeSettingsProbe) => {
                const registry = new ProviderProbeRegistry();
                registry.register("supabase-google", supabase);
                registry.register("supabase-jwks", supabase);
                return registry;
            },
        },
        SupabaseRuntimeSettingsProbe,
        SupabaseManagementOAuthService,
        SupabaseManagementAdapter,
        Auth0ManagementAdapter,
        ProviderManagementRegistry,
        ProviderSettingsService,
        AuthOnboardingService,
        AuthManagedDiscoveryService,
    ],
    exports: [AuthCredentialService, AuthStateStoreService, AccountIdentifierClaimService, ClientIdentityDirectoryService, ClientSessionService, LocalPasswordEnrollmentService, AuthProviderRegistry, AuthProviderRuntimeService, ProviderOnboardingRegistry, AuthOnboardingService, AuthManagedDiscoveryService, SMS_SENDER, JwtModule],
})
export class ClientAuthModule {}
