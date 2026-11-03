import type { OnboardingAdapter, OnboardingFieldDefinition } from "@mosaic-base/auth-provider-contract";

/** Built-in plugin descriptions belong to the plugin, not the parent administration UI. */
export function withBuiltinOnboardingLocales(adapter: OnboardingAdapter): OnboardingAdapter {
    const kind = adapter.manifest.providerKind;
    const common: Record<string, { label: string; help?: string }> = {
        issuer: {
            label: kind === "auth0" ? "Auth0 issuer" : "Issuer",
            ...(kind === "auth0"
                ? { help: "Enter the complete tenant URL, including https://, rather than a bare hostname." }
                : {}),
        },
        clientId: {
            label: kind === "auth0" ? "Login application Client ID" : "Client ID",
            ...(kind === "auth0"
                ? { help: "Use a Regular Web Application, not a Management API or Machine-to-Machine application." }
                : {}),
        },
        clientSecret: {
            label: kind === "auth0" ? "Login application Client Secret" : "Client Secret",
            ...(kind === "auth0"
                ? {
                      help: "Pair it with the Regular Web Application Client ID above; do not use a Management API or M2M secret.",
                  }
                : {}),
        },
        redirectUri: {
            label: "Platform callback",
            ...(kind === "auth0"
                ? { help: "Add this exact fixed URL to Auth0 Allowed Callback URLs." }
                : kind === "supabase"
                ? { help: "Allow this fixed callback and its state parameter in the Supabase redirect allowlist." }
                : {}),
        },
        connection: {
            label: "Connection (optional)",
            help: "Leave blank for hosted login. google-oauth2 selects the configured Google path; other names restrict the hosted entry.",
        },
        accessTokenAudience: {
            label: "Access token audience (optional)",
            help: "Set only when the browser needs an access token with the protected API's exact audience.",
        },
        projectUrl: { label: "Project URL" },
        clientKey: {
            label: "Public client key",
            help: "Use the project's publishable or valid anon key for public settings and code exchange. No management grant is needed.",
        },
        loginDomains: {
            label: "Login domains",
            help: "One email domain per line. Sign-ins with an email on a declared domain route to this identity source; a domain can be declared by only one enabled source.",
        },
        ssoEnforced: {
            label: "Enforce SSO",
            help: "Accounts whose email hits a declared domain can only sign in through this identity source. Enabling requires one successful trial sign-in first.",
        },
        serviceUrl: {
            label: "Better Auth service URL",
            help: "Enter the deployed service origin. The platform derives its OIDC issuer.",
        },
        managementKey: {
            label: "Dedicated management key",
            help: "Pair with the service's BETTER_AUTH_MANAGEMENT_KEY. This manages login methods and is not a Google secret.",
        },
        allowUsername: {
            label: "Allow username sign-in",
            help: "Usernames are explicit platform login identifiers; third-party profiles do not create them automatically.",
        },
        allowEmail: {
            label: "Allow email sign-in",
            help: "Verification delivery is not connected; this identifier cannot currently be published for login.",
        },
        allowPhone: {
            label: "Allow phone sign-in",
            help: "Verification delivery is not connected; this identifier cannot currently be published for login.",
        },
        registrationEnabled: { label: "Allow registration" },
        minimumPasswordLength: {
            label: "Minimum password length",
            help: "The platform minimum is 8. It can be raised, never lowered.",
        },
        maximumPasswordLength: { label: "Maximum password length", help: "The platform maximum is 128." },
    };
    const fields = (values?: OnboardingFieldDefinition[]) =>
        values?.map((field) => ({
            ...field,
            i18n: {
                ...field.i18n,
                "en-US": {
                    label: field.label,
                    ...(field.help ? { help: field.help } : {}),
                    ...common[field.key],
                    ...field.i18n?.["en-US"],
                },
            },
        }));
    const names: Record<string, string> = {
        "username-password": "Built-in authentication",
        oidc: "Standard OIDC",
        auth0: "Auth0",
        supabase: "Supabase",
        "better-auth": "Better Auth",
    };
    return {
        ...adapter,
        manifest: {
            ...adapter.manifest,
            i18n: {
                ...adapter.manifest.i18n,
                "en-US": { displayName: names[kind] || adapter.manifest.displayName || kind },
            },
            sourcePublicFields: fields(adapter.manifest.sourcePublicFields),
            manualPublicFields: fields(adapter.manifest.manualPublicFields) || [],
            runtimeSecretFields: fields(adapter.manifest.runtimeSecretFields) || [],
            provisioningCredentialFields: fields(adapter.manifest.provisioningCredentialFields) || [],
        },
    };
}
