import { IsBoolean, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, IsNotEmpty } from "class-validator";

export class ManagedDiscoveryDto {
    @IsString()
    providerKind: string;

    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    integrationKey: string;

    /** Accepted once, encrypted immediately, and never returned in discovery output. */
    @IsObject()
    provisioningPayload: Record<string, unknown>;

    /** Omitted means the stable platform default C-end Realm. */
    @IsOptional()
    @IsString()
    realmKey?: string;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;
}

export class CreateAuthIntegrationDto {
    @IsString() @Matches(/^[a-z][a-z0-9-]{0,63}$/) integrationKey: string;
    @IsString() providerKind: string;
    @IsOptional() @IsObject() publicConfig?: Record<string, unknown>;
    @IsOptional() @IsObject() runtimeSecret?: Record<string, string>;
}
export class ConfigureAuthIntegrationDto {
    @IsOptional() @IsObject() publicConfig?: Record<string, unknown>;
    @IsOptional() @IsObject() runtimeSecret?: Record<string, string>;
    @IsOptional() @IsObject() managementCredential?: Record<string, string>;
}
export class SetAuthIntegrationStatusDto {
    @IsBoolean() enabled: boolean;
    @IsIn(["pause","revoke"]) sessionAction: "pause" | "revoke";
}
export class ImportAuthMethodDto {
    @IsOptional() @IsString() @Matches(/^[a-z][a-z0-9-]{0,63}$/) connectionKey?: string;
    @IsOptional() @IsString() realmKey?: string;
    @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class CreateAuthSourceDto {
    @IsString() providerKind: string;
    @IsString() @IsNotEmpty() @MaxLength(100) displayName: string;
    @IsObject() values: Record<string, unknown>;
    @IsOptional() @IsObject() managementCredential?: Record<string,string>;
}
export class ConfigureAuthSourceDto {
    @IsString() @IsNotEmpty() @MaxLength(100) displayName: string;
    @IsObject() values: Record<string, unknown>;
    @IsOptional() @IsObject() managementCredential?: Record<string,string>;
}
