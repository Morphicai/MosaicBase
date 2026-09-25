import { IsBoolean, IsObject, IsOptional, IsString, Matches } from "class-validator";

export class CreateManualOnboardingDto {
    @IsString()
    providerKind: string;

    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey: string;

    @IsObject()
    input: Record<string, unknown>;

    @IsOptional()
    @IsString()
    realmKey?: string;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;
}

export class ApplyOnboardingDto {
    @IsString()
    runId: string;

    @IsString()
    planVersion: string;

    @IsString()
    providerKind: string;

    @IsObject()
    input: Record<string, unknown>;

    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey: string;

    @IsOptional()
    @IsString()
    realmKey?: string;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;
}

export class ApplyManagedOnboardingDto {
    @IsString()
    runId: string;

    @IsString()
    planVersion: string;

    @IsString()
    providerKind: string;

    @IsString()
    connectionKey: string;

    @IsOptional()
    @IsString()
    realmKey?: string;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;
}
