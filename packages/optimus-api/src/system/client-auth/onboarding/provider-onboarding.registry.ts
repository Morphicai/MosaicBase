import { Injectable } from "@nestjs/common";
import { OnboardingAdapterManifest, OnboardingAdapterRegistry } from "@optimus/auth-provider-contract";
import { auth0OnboardingAdapter, googleOnboardingAdapter, supabaseOnboardingAdapter, usernamePasswordOnboardingAdapter } from "./provider-onboarding.adapters";

@Injectable()
export class ProviderOnboardingRegistry {
    private readonly registry: OnboardingAdapterRegistry;

    constructor() {
        const configured = (process.env.AUTH_ONBOARDING_PROVIDER_ALLOWLIST || "")
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
        this.registry = new OnboardingAdapterRegistry(configured);
        this.registry.register(auth0OnboardingAdapter);
        this.registry.register(googleOnboardingAdapter);
        this.registry.register(supabaseOnboardingAdapter);
        this.registry.register(usernamePasswordOnboardingAdapter);
    }

    list(): OnboardingAdapterManifest[] {
        return this.registry.list();
    }

    get(providerKind: string) {
        return this.registry.get(providerKind);
    }
}
