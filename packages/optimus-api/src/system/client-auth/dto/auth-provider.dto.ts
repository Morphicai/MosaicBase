import { IsOptional, IsString, Matches, MaxLength } from "class-validator";

/** Clients may choose only a named Connection already bound to the Realm. */
export class BeginProviderAuthDto {
    @IsOptional()
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey?: string;
}

/** OIDC uses code/state; token-exchange Drivers (such as Supabase) use accessToken. */
export class CompleteProviderAuthDto {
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
}
