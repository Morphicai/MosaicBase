import { BadRequestException } from "@nestjs/common";
import { AuthProviderConnection, VerifiedExternalIdentity } from "@mosaic-base/auth-provider-contract";
import { AuthMethodKind } from "../entities/auth-connection.entity";
import { auth0GoogleSubject, GOOGLE_ISSUER } from "./google-preset";
import { normalizeIssuer } from "./jwt-verifier";
import { connectionLoginDomains, loginDomainOfIdentifier } from "../auth-login-domains";
import { OIDC_DOMAIN_EMAIL_SOURCE, OIDC_VERIFIED_EMAIL_SOURCE } from "./generic-oidc.provider";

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
                ) ||
                // 企业 OIDC 声明域名的邮箱证明(独立分支,与 Google 预设的 methodKind 收窄无关):
                // 管理员声明 loginDomains 是信任锚,上游 issuer/subject 一致性 + 邮箱域命中声明域即可采信。
                source.driverKey === "generic-oidc" && source.publicConfig.methodKind === AuthMethodKind.FEDERATED &&
                identity.verifiedEmail.source === OIDC_DOMAIN_EMAIL_SOURCE && identity.verifiedEmail.method === "oidc-email-verified" &&
                identity.verifiedEmail.evidenceRef === "verified-oidc-id-token" &&
                identity.verifiedEmail.upstreamIssuer === normalizeIssuer(identity.issuer) &&
                identity.verifiedEmail.upstreamSubject === identity.subject &&
                oidcDeclaredDomainEmail(source.publicConfig, identity.verifiedEmail.value) ||
                // 飞书企业自建应用的租户成员邮箱证明(feishu-live-verification 实证形态):
                // 信任锚是租户边界——自建应用只能读到本企业成员的通讯录邮箱,
                // 上游 issuer/subject 一致性由运行期闸口与本校验共同保证。
                source.driverKey === "feishu-web" &&
                identity.verifiedEmail.source === "feishu-tenant-email" &&
                identity.verifiedEmail.method === "feishu-userinfo" &&
                identity.verifiedEmail.evidenceRef === "feishu-userinfo-email" &&
                identity.verifiedEmail.upstreamIssuer === identity.issuer &&
                identity.verifiedEmail.upstreamSubject === identity.subject ||
                // IdP 自证邮箱(slack-oidc-onboarding):Driver 只在 IdP 显式签发 email_verified=true 时
                // 产出该源;准入校验只认精确形态 + 上游 issuer/subject 一致性(生产侧已卡死 claim)。
                source.driverKey === "generic-oidc" &&
                identity.verifiedEmail.source === OIDC_VERIFIED_EMAIL_SOURCE &&
                identity.verifiedEmail.method === "oidc-email-verified" &&
                identity.verifiedEmail.evidenceRef === "verified-oidc-id-token" &&
                identity.verifiedEmail.upstreamIssuer === normalizeIssuer(identity.issuer) &&
                identity.verifiedEmail.upstreamSubject === identity.subject
            )) throw new BadRequestException("Provider returned an untrusted email proof");
            if (identity.verifiedPhone && !(source.driverKey === "supabase-phone-otp" && source.publicConfig.methodKind === "phone" &&
                identity.evidence.protocol === "supabase-phone-otp" && identity.profile?.phoneVerified === true && identity.verifiedPhone.value === identity.profile?.phone &&
                identity.verifiedPhone.source === "supabase-phone-otp" && identity.verifiedPhone.method === "sms-otp" && identity.verifiedPhone.evidenceRef === "verified-supabase-sms-otp" &&
                identity.verifiedPhone.upstreamIssuer === identity.issuer && identity.verifiedPhone.upstreamSubject === identity.subject)) throw new BadRequestException("Provider returned an untrusted phone proof");
}

/** 邮箱的域必须命中该 Connection 声明的登录域名,证明才属于本 Connection 的管辖。 */
function oidcDeclaredDomainEmail(publicConfig: Record<string, unknown> | null | undefined, email: string): boolean {
    const domain = loginDomainOfIdentifier(email);
    return !!domain && connectionLoginDomains(publicConfig).includes(domain);
}
