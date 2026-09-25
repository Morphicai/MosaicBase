import { IsBoolean, IsObject, IsOptional, IsString, Matches } from "class-validator";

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
