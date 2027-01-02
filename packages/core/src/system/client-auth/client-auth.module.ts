import { configuredNpmDriverKeys } from './auth-control.constants';
import type { ProviderExtension } from '@mosaic-base/auth-provider-contract';
import { AUTH_FEDERATED_EXTENSIONS, loadDeployedAuthProviders } from './providers/auth-mf.loader';
import { AuthAccountSecurityService } from "./auth-account-security.service";
import { SupabasePhoneOtpProvider } from "./providers/supabase-phone-otp.provider";
import { BetterAuthOidcProvider } from './providers/better-auth-oidc.provider';
import { DefaultBetterAuthService } from './onboarding/default-better-auth.service';
import { SupabaseGoogleProvider } from "./providers/supabase-google.provider";
import { SupabaseSocialProvider } from "./providers/supabase-social.provider";
import { SupabasePasswordProvider } from "./providers/supabase-password.provider";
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
import { AdminAuthIdentityEntity } from "./entities/admin-auth-identity.entity";
import { AdminInvitationEntity } from "./entities/admin-invitation.entity";
import { AdminInvitationService } from "./admin-invitation.service";
import { AdminInvitationController } from "./admin-invitation.controller";
import { ADMIN_INVITATION_SENDER } from "./admin-invitation.sender";
import { AuthCanonicalIdentityEntity } from "./entities/auth-canonical-identity.entity";
import { AuthIdentifierAuditEntity } from "./entities/auth-identifier-audit.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "./entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "./entities/auth-local-credential.entity";
import { AuthApplicationEntity } from "./entities/auth-application.entity";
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
import { AuthSsoDiscoveryService } from "./auth-sso-discovery.service";
import { GenericOidcProvider } from "./providers/generic-oidc.provider";
import { LocalPasswordIdentityStore } from "./providers/local-password-identity.store";
import { LocalPasswordEnrollmentService } from "./providers/local-password-enrollment.service";
import { LocalPasswordDriver } from "./providers/local-password.provider";
import { JwksResolver } from "./providers/jwt-verifier";
import { SupabaseJwksProvider } from "./providers/supabase.provider";
import { WeChatMiniProvider, WeChatWebProvider } from "./providers/wechat.provider";
import { FeishuWebProvider } from "./providers/feishu.provider";
import { AuthProviderController } from "./auth-provider.controller";
import { OidcActorController } from "./oidc-actor.controller";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { AdminSsoController } from "./admin-sso.controller";
import { AdminSsoCompletionService } from "./admin-sso-completion.service";
import { AdminIdentityLinkService } from "./admin-identity-link.service";
import { RemoteProviderDriver } from "./providers/remote-provider";
import { SMS_SENDER, UnconfiguredSmsSender } from "./providers/sms-sender";
import { AuthModule } from "../auth/auth.module";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { ProviderOnboardingRegistry } from "./onboarding/provider-onboarding.registry";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "./onboarding/auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "./onboarding/auth-onboarding-plan.entity";
import { AuthOnboardingController } from "./onboarding/auth-onboarding.controller";
import { UserEntity } from "../user/user.entity";
import { AuthProviderIntegrationService } from "./onboarding/auth-provider-integration.service";
import { UserModule } from "../user/user.module";
import { I18nModule } from "../i18n/i18n.module";
import { NotificationModule } from "../messaging/notification.module";

@Module({
    imports: [ConfigModule, NotificationModule, ServiceOpsModule, forwardRef(() => AuthModule), forwardRef(() => UserModule), forwardRef(() => I18nModule), JwtModule.registerAsync({
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
            secret: config.get("CLIENT_USER_JWT_SECRET", "default-client-jwt-secret"),
            signOptions: { algorithm: "HS256" as const },
            verifyOptions: { algorithms: ["HS256" as const] },
        }),
    }), TypeOrmModule.forFeature([
        AdminAuthIdentityEntity,
        AdminInvitationEntity,
        AuthApplicationEntity,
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
    controllers: [AuthCredentialController, AuthControlPlaneController, AuthProviderController, AuthOnboardingController, AccountIdentifierClaimController, AdminSsoController, AdminInvitationController, OidcActorController],
    providers: [AuthAccountSecurityService,
        AuthCredentialService,
        AuthStateStoreService,
        AccountIdentifierClaimService,
        { provide: CONTACT_VERIFICATION_SENDER, useClass: SmtpContactVerificationSender },
        { provide: ADMIN_INVITATION_SENDER, useClass: SmtpContactVerificationSender },
        AdminInvitationService,
        ClientIdentityDirectoryService,
        ClientSessionService,
        AuthControlPlaneService,
        AuthSsoDiscoveryService,
        JwksResolver,
        GenericOidcProvider,
        LocalPasswordIdentityStore,
        LocalPasswordEnrollmentService,
        LocalPasswordDriver,
        SupabaseJwksProvider,
        SupabaseGoogleProvider,
        SupabaseSocialProvider,
        SupabasePasswordProvider,
        SupabasePhoneOtpProvider,
        BetterAuthOidcProvider,
        WeChatWebProvider,
        WeChatMiniProvider,
        FeishuWebProvider,
        RemoteProviderDriver,
        { provide: SMS_SENDER, useClass: UnconfiguredSmsSender },
        {
            provide: AUTH_FEDERATED_EXTENSIONS,
            useFactory: async () => {
                const extensions = await loadDeployedAuthProviders();
                if (configuredNpmDriverKeys().includes('morphix')) {
                    // Static deployment artifact. Never resolve a package name from a request or config row.
                    const { createDevExtension } = require('../../../extensions/morphix-auth.cjs');
                    extensions.push(createDevExtension(process.env));
                }
                return extensions;
            },
        },
        {
            provide: AuthProviderRegistry,
            inject: [AUTH_FEDERATED_EXTENSIONS, GenericOidcProvider, LocalPasswordDriver, SupabaseJwksProvider, WeChatWebProvider, WeChatMiniProvider, FeishuWebProvider, RemoteProviderDriver, SupabaseGoogleProvider, SupabaseSocialProvider, SupabasePasswordProvider, SupabasePhoneOtpProvider, BetterAuthOidcProvider],
            useFactory: (extensions: ProviderExtension[], oidc: GenericOidcProvider, localPassword: LocalPasswordDriver, supabase: SupabaseJwksProvider, wechatWeb: WeChatWebProvider, wechatMini: WeChatMiniProvider, feishuWeb: FeishuWebProvider, remote: RemoteProviderDriver, supabaseGoogle: SupabaseGoogleProvider, supabaseSocial: SupabaseSocialProvider, supabasePassword: SupabasePasswordProvider, supabasePhone: SupabasePhoneOtpProvider, betterAuth: BetterAuthOidcProvider) => {
                const registry = new AuthProviderRegistry();
                registry.initialize([oidc, localPassword, supabase, wechatWeb, wechatMini, feishuWeb, remote, supabaseGoogle, supabaseSocial, supabasePassword, supabasePhone, betterAuth, ...extensions.map(item => item.runtime!)]);
                return registry;
            },
        },
        AuthProviderRuntimeService,
        AuthProviderSourceService,
        AdminSsoCompletionService,
        AdminIdentityLinkService,
        {
            provide: ProviderOnboardingRegistry,
            inject: [AUTH_FEDERATED_EXTENSIONS],
            useFactory: (extensions: ProviderExtension[]) => {
                const registry = new ProviderOnboardingRegistry();
                for (const extension of extensions) registry.register(extension.config!);
                return registry;
            },
        },
        DefaultBetterAuthService,
        AuthProviderIntegrationService,
    ],
    exports: [AuthCredentialService, AuthStateStoreService, AccountIdentifierClaimService, ClientIdentityDirectoryService, ClientSessionService, LocalPasswordEnrollmentService, AuthProviderRegistry, AuthProviderRuntimeService, ProviderOnboardingRegistry, AuthProviderIntegrationService, AuthControlPlaneService, SMS_SENDER, JwtModule],
})
export class ClientAuthModule {}
