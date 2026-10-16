import { OnboardingAdapterRegistry } from "@mosaic-base/auth-provider-contract";
import { auth0OnboardingAdapter, googleOnboardingAdapter, supabaseOnboardingAdapter, usernamePasswordOnboardingAdapter } from "./provider-onboarding.adapters";

describe("Provider onboarding contract", () => {
    it("registers Auth0 and Supabase catalog entries and validates provider-specific fields", () => {
        const registry = new OnboardingAdapterRegistry();
        registry.register(auth0OnboardingAdapter);
        registry.register(googleOnboardingAdapter);
        registry.register(supabaseOnboardingAdapter);
        registry.register(usernamePasswordOnboardingAdapter);
        expect(registry.list().map((item) => item.providerKind)).toEqual(["auth0", "google", "supabase", "username-password"]);

        const supabase = registry.get("supabase");
        expect(supabase.validateManual({
            issuer: "https://project.supabase.co/auth/v1",
            jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json",
            audience: "authenticated",
        }).valid).toBe(true);
        expect(supabase.validateManual({ issuer: "https://project.supabase.co/auth/v1", audience: "authenticated" }).valid).toBe(false);
        expect(supabase.normalizeManual({ issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/jwks", audience: "authenticated" }).runtimeSecret).toBeUndefined();
        expect(registry.get("username-password").validateManual({}).valid).toBe(true);
    });

    it("pins Google protocol fields and keeps its Secret outside the public preview", () => {
        const input = { clientId: "web.apps.googleusercontent.com", redirectUri: "https://api.example.com/api/auth/callback", clientSecret: "private" };
        expect(googleOnboardingAdapter.validateManual(input).valid).toBe(true);
        expect(googleOnboardingAdapter.normalizeManual(input)).toEqual({
            publicConfig: { issuer: "https://accounts.google.com", discoveryUrl: "https://accounts.google.com/.well-known/openid-configuration", clientId: input.clientId, redirectUri: input.redirectUri, scope: "openid profile email" },
            runtimeSecret: { clientSecret: "private" },
        });
        expect(googleOnboardingAdapter.validateManual({ ...input, redirectUri: "https://api.example.com/evil" }).valid).toBe(false);
    });

    it("rejects duplicate, unknown and secret-bearing public configuration paths", () => {
        const registry = new OnboardingAdapterRegistry(["supabase"]);
        expect(() => registry.register(auth0OnboardingAdapter)).toThrow("not allowlisted");
        registry.register(supabaseOnboardingAdapter);
        expect(() => registry.register(supabaseOnboardingAdapter)).toThrow("Duplicate");
        expect(() => registry.get("auth0")).toThrow("Unknown");

        const auth0 = new OnboardingAdapterRegistry();
        auth0.register(auth0OnboardingAdapter);
        expect(auth0.get("auth0").validateManual({
            issuer: "https://tenant.example.com/",
            clientId: "client",
            redirectUri: "https://app.example.com/callback",
            clientSecret: "server-only",
        }).valid).toBe(true);
    });
});
