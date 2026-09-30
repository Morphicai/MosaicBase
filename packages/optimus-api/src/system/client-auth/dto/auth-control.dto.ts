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
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey: string;

    @IsString()
    driverKey: string;

    @IsOptional()
    @IsIn(["google", "password"])
    methodKind?: "google" | "password";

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
}

/** Runtime Secret is write-only; omitting it preserves the current credential version. */
export class UpdateAuthConnectionConfigurationDto {
    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;

    @IsOptional()
    @IsObject()
    runtimeSecret?: Record<string, unknown>;
}
