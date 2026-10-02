import { IsBoolean, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, IsNotEmpty } from "class-validator";

export class CreateAuthIntegrationDto {
    @IsString() @Matches(/^[a-z][a-z0-9-]{0,63}$/) integrationKey: string;
    @IsString() providerKind: string;
    @IsOptional() @IsObject() publicConfig?: Record<string, unknown>;
    @IsOptional() @IsObject() runtimeSecret?: Record<string, string>;
}
export class ConfigureAuthIntegrationDto {
    @IsOptional() @IsObject() publicConfig?: Record<string, unknown>;
    @IsOptional() @IsObject() runtimeSecret?: Record<string, string>;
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
}
export class ConfigureAuthSourceDto {
    @IsString() @IsNotEmpty() @MaxLength(100) displayName: string;
    @IsObject() values: Record<string, unknown>;
}
