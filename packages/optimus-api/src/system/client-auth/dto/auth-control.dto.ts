import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min } from "class-validator";

export class CreateAuthIdentityDomainDto {
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    domainKey: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(100)
    name: string;
}

export class UpdateAuthIdentityDomainLinkPolicyDto {
    @IsObject()
    policy: Record<string, unknown>;
}

export class ReviewAuthIdentifierDisputeDto {
    @IsIn(["no-transfer", "manual-recovery-required"])
    decision: "no-transfer" | "manual-recovery-required";
}

export class CreateAuthRealmDto {
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    realmKey: string;

    @IsString()
    @MaxLength(100)
    name: string;

    @IsString()
    identityDomainId: string;

    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;

}

/** Realm runtime settings are administrator-owned; browser callers never supply them. */
export class UpdateAuthRealmDto {
    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;
}

export class CreateAuthConnectionDto {
    @IsOptional() @IsString() @MaxLength(100) displayName?: string;
    @IsOptional() @IsObject() runtimeSecret?: Record<string, string>;
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey: string;

    @IsString()
    driverKey: string;

    @IsOptional()
    @IsIn(["google", "password", "federated"])
    methodKind?: "google" | "password" | "federated";

    @IsOptional()
    @IsString()
    integrationId?: string;

    @IsOptional()
    @IsString()
    @MaxLength(191)
    upstreamMethodKey?: string;

    @IsOptional()
    @IsString()
    @Matches(/^authcred_[A-Za-z0-9-]+$/)
    credentialRef?: string;

    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;

    @IsOptional()
    @IsIn(["standard", "test"])
    resourceKind?: "standard" | "test";
}

export class BindAuthConnectionDto {
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @IsString()
    connectionId: string;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;

    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(1000)
    displayOrder?: number;

    @IsOptional()
    @IsObject()
    bindingConfig?: Record<string, unknown>;
}

export class UpdateAuthRealmBindingDto {
    @IsOptional()
    @IsIn(["pause", "revoke"])
    sessionAction?: "pause" | "revoke";
    @IsOptional()
    @IsObject()
    bindingConfig?: Record<string, unknown>;
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;

    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(1000)
    displayOrder?: number;
}

export class SetAuthConnectionStatusDto {
    @IsBoolean()
    enabled: boolean;
    @IsOptional()
    @IsIn(["pause", "revoke"])
    sessionAction?: "pause" | "revoke";
}

/** Runtime Secret is write-only; omitting it preserves the current credential version. */
export class UpdateAuthConnectionConfigurationDto {
    @IsOptional() @IsString() @MaxLength(100) displayName?: string;
    @IsOptional()
    @IsObject()
    sessionPolicy?: { requireProviderLease: boolean };
    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;

    @IsOptional()
    @IsObject()
    runtimeSecret?: Record<string, unknown>;
}
