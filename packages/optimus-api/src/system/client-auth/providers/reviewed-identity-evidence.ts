import { BadRequestException } from "@nestjs/common";
import { AuthProviderConnection, VerifiedExternalIdentity } from "@mosaic-base/auth-provider-contract";
import { AuthMethodKind } from "../entities/auth-connection.entity";
import { auth0GoogleSubject, GOOGLE_ISSUER } from "./google-preset";
import { normalizeIssuer } from "./jwt-verifier";

export function validateReviewedIdentityEvidence(source: AuthProviderConnection, identity: VerifiedExternalIdentity) {
            const auth0Subject = source.publicConfig?.connection === "google-oauth2" && typeof source.publicConfig?.issuer === "string" &&
                identity.issuer === normalizeIssuer(source.publicConfig.issuer) ? auth0GoogleSubject(identity.subject) : null;
            if (identity.canonicalIdentity && !(
                ["generic-oidc", "supabase-google"].includes(source.driverKey) && source.publicConfig.methodKind === AuthMethodKind.GOOGLE &&
                identity.canonicalIdentity.issuer === GOOGLE_ISSUER && (
                    identity.issuer === GOOGLE_ISSUER && identity.canonicalIdentity.subject === identity.subject && identity.canonicalIdentity.proof === "google-id-token" ||
                    auth0Subject && identity.canonicalIdentity.subject === auth0Subject && identity.canonicalIdentity.proof === "trusted-upstream-google" ||
                    source.driverKey === "supabase-google" && identity.evidence.protocol === "supabase-google-pkce" && identity.canonicalIdentity.proof === "supabase-google-userinfo"
                )
            )) throw new BadRequestException("Provider returned an untrusted canonical identity");
            if (identity.verifiedEmail && !(
                (source.driverKey === "generic-oidc" || source.driverKey === "supabase-google") && source.publicConfig.methodKind === AuthMethodKind.GOOGLE &&
                identity.verifiedEmail.value === identity.profile?.email && identity.profile?.emailVerified === true &&
                identity.verifiedEmail.upstreamIssuer === identity.issuer && identity.verifiedEmail.upstreamSubject === identity.subject && (
                    identity.issuer === GOOGLE_ISSUER && identity.verifiedEmail.source === "google-id-token" &&
                    identity.verifiedEmail.method === "oidc-email-verified" && identity.verifiedEmail.evidenceRef === "verified-google-id-token" &&
                    identity.canonicalIdentity?.subject === identity.subject ||
                    auth0Subject && identity.verifiedEmail.source === "auth0-google-social" &&
                    identity.verifiedEmail.method === "auth0-social-email-verified" && identity.verifiedEmail.evidenceRef === "verified-auth0-id-token" &&
                    identity.canonicalIdentity?.subject === auth0Subject ||
                    source.driverKey === "supabase-google" && identity.evidence.protocol === "supabase-google-pkce" && identity.verifiedEmail.source === "supabase-google-social" &&
                    identity.verifiedEmail.method === "supabase-google-userinfo" && identity.verifiedEmail.evidenceRef === "verified-supabase-google-pkce" &&
                    identity.canonicalIdentity?.proof === "supabase-google-userinfo"
                )
            )) throw new BadRequestException("Provider returned an untrusted email proof");
            if (identity.verifiedPhone && !(source.driverKey === "supabase-phone-otp" && source.publicConfig.methodKind === "phone" &&
                identity.evidence.protocol === "supabase-phone-otp" && identity.profile?.phoneVerified === true && identity.verifiedPhone.value === identity.profile?.phone &&
                identity.verifiedPhone.source === "supabase-phone-otp" && identity.verifiedPhone.method === "sms-otp" && identity.verifiedPhone.evidenceRef === "verified-supabase-sms-otp" &&
                identity.verifiedPhone.upstreamIssuer === identity.issuer && identity.verifiedPhone.upstreamSubject === identity.subject)) throw new BadRequestException("Provider returned an untrusted phone proof");
}
