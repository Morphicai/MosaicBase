import { Injectable } from "@nestjs/common";
import { ProviderManagementAdapter } from "@mosaic-base/auth-provider-contract";
import { Auth0ManagementAdapter } from "./auth0-management.adapter";
import { SupabaseManagementAdapter } from "./supabase-management.adapter";

@Injectable()
export class ProviderManagementRegistry {
    private readonly adapters = new Map<string, ProviderManagementAdapter>();

    constructor(supabase: SupabaseManagementAdapter, auth0: Auth0ManagementAdapter) {
        this.register(supabase);
        this.register(auth0);
    }

    register(adapter: ProviderManagementAdapter): void {
        if (this.adapters.has(adapter.providerKind)) throw new Error(`Provider Management Adapter is registered twice: ${adapter.providerKind}`);
        this.adapters.set(adapter.providerKind, adapter);
    }

    get(providerKind: string): ProviderManagementAdapter | null {
        return this.adapters.get(providerKind) || null;
    }
}
