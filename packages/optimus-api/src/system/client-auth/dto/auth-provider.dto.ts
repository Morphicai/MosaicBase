import { IsObject, IsOptional, IsString, Matches, MaxLength } from "class-validator";

/** Clients may choose only a named Connection already bound to the Realm. */
export class BeginProviderAuthDto {
    @IsOptional()
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey?: string;

    @IsOptional()
    @IsString()
    @MaxLength(32)
    operation?: string;
}

/** OIDC uses code/state; token-exchange Drivers (such as Supabase) use accessToken. */
export class CompleteProviderAuthDto {
    @IsOptional()
    @IsObject()
    values?: Record<string, unknown>;
    @IsOptional()
    @IsString()
    @MaxLength(4096)
    code?: string;

    @IsOptional()
    @IsString()
    @MaxLength(512)
    state?: string;

    @IsOptional()
    @IsString()
    @MaxLength(16_384)
    accessToken?: string;

    @IsOptional()
    @IsString()
    @MaxLength(191)
    identifier?: string;

    @IsOptional()
    @IsString()
    @MaxLength(32)
    identifierKind?: string;

    @IsOptional()
    @IsString()
    @MaxLength(1024)
    password?: string;
}

export class NativePasswordEnrollmentDto {
    @IsOptional()
    @IsString()
    @MaxLength(50)
    username?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    email?: string;

    @IsOptional()
    @IsString()
    @MaxLength(32)
    phone?: string;

    @IsString()
    @MaxLength(1024)
    password: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    nickname?: string;
}
