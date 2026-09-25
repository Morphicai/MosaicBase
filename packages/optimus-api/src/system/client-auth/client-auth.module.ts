import { forwardRef, Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthCredentialController } from "./auth-credential.controller";
import { AuthCredentialService } from "./auth-credential.service";
import { AuthStateStoreService } from "./auth-state-store.service";
import { AuthCredentialEntity } from "./entities/auth-credential.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "./entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "./entities/auth-local-credential.entity";
import { AuthLocalIdentifierEntity } from "./entities/auth-local-identifier.entity";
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
import { FakeSmsSender, SMS_SENDER } from "./providers/sms-sender";
import { AuthModule } from "../auth/auth.module";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { ProviderOnboardingRegistry } from "./onboarding/provider-onboarding.registry";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "./onboarding/auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "./onboarding/auth-onboarding-plan.entity";
import { AuthOnboardingController } from "./onboarding/auth-onboarding.controller";
import { AuthOnboardingService } from "./onboarding/auth-onboarding.service";
import { AuthManagedDiscoveryService } from "./onboarding/auth-managed-discovery.service";
import { DefaultClientKeyCompatibilityService } from "./default-client-key-compatibility.service";

@Module({
    imports: [ConfigModule, forwardRef(() => AuthModule), JwtModule.registerAsync({
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
            secret: config.get("CLIENT_USER_JWT_SECRET", "default-client-jwt-secret"),
        }),
    }), TypeOrmModule.forFeature([
        AuthCredentialEntity,
        AuthConnectionEntity,
        AuthExternalIdentityEntity,
        AuthIdentityDomainEntity,
        AuthLocalCredentialEntity,
        AuthLocalIdentifierEntity,
        AuthRealmEntity,
        AuthRealmConnectionEntity,
        AuthSessionEntity,
        AuthTransactionEntity,
        ClientUserEntity,
        ServiceRegistryEntity,
        AuthProviderIntegrationEntity,
        AuthOnboardingRunEntity,
        AuthOnboardingPlanEntity,
    ])],
    controllers: [AuthCredentialController, AuthControlPlaneController, AuthProviderController, AuthOnboardingController],
    providers: [
        AuthCredentialService,
        AuthStateStoreService,
        ClientIdentityDirectoryService,
        ClientSessionService,
        AuthControlPlaneService,
        JwksResolver,
        GenericOidcProvider,
        LocalPasswordIdentityStore,
        LocalPasswordEnrollmentService,
        LocalPasswordDriver,
        SupabaseJwksProvider,
        WeChatWebProvider,
        WeChatMiniProvider,
        RemoteProviderDriver,
        { provide: SMS_SENDER, useClass: FakeSmsSender },
        {
            provide: AuthProviderRegistry,
            inject: [GenericOidcProvider, LocalPasswordDriver, SupabaseJwksProvider, WeChatWebProvider, WeChatMiniProvider, RemoteProviderDriver],
            useFactory: (oidc: GenericOidcProvider, localPassword: LocalPasswordDriver, supabase: SupabaseJwksProvider, wechatWeb: WeChatWebProvider, wechatMini: WeChatMiniProvider, remote: RemoteProviderDriver) => {
                const registry = new AuthProviderRegistry();
                registry.initialize([oidc, localPassword, supabase, wechatWeb, wechatMini, remote]);
                return registry;
            },
        },
        AuthProviderRuntimeService,
        ProviderOnboardingRegistry,
        AuthOnboardingService,
        AuthManagedDiscoveryService,
        DefaultClientKeyCompatibilityService,
    ],
    exports: [AuthCredentialService, AuthStateStoreService, ClientIdentityDirectoryService, ClientSessionService, LocalPasswordEnrollmentService, AuthProviderRegistry, AuthProviderRuntimeService, ProviderOnboardingRegistry, AuthOnboardingService, AuthManagedDiscoveryService, SMS_SENDER, JwtModule],
})
export class ClientAuthModule {}
