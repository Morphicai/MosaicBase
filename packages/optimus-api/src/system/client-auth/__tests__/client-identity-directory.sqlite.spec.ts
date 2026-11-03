import { providerAccountIssuer } from "@mosaic-base/auth-provider-contract";
import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { ClientIdentityDirectoryService, VerifiedClientIdentity } from "../client-identity-directory.service";
import { AuthCanonicalIdentityEntity } from "../entities/auth-canonical-identity.entity";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthIdentifierAuditEntity } from "../entities/auth-identifier-audit.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";

describe("ClientIdentityDirectoryService SQLite ownership", () => {
    let database: Connection;
    let directory: ClientIdentityDirectoryService;
    let domainId: string;
    let connectionIds: string[];

    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";
        database = await createConnection({
            ...createDatabaseConfig({ entities: [
                ClientUserEntity,
                AuthIdentityDomainEntity,
                AuthConnectionEntity,
                AuthRealmEntity,
                AuthRealmConnectionEntity,
                AuthExternalIdentityEntity,
                AuthCanonicalIdentityEntity,
                AuthAccountIdentifierEntity,
                AuthLocalCredentialEntity,
                AuthIdentifierAuditEntity,
                AuthProviderIntegrationEntity,
            ] }),
            name: `identity-directory-${Date.now()}-${Math.random()}`,
        } as never);
        const domainRepo = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domainRepo.save(domainRepo.create({ domainKey: "test-domain", name: "Test domain", ownerScope: "system", enabled: true }));
        domainId = String(domain.identityDomainId);
        const connectionRepo = database.getRepository(AuthConnectionEntity);
        const first = await connectionRepo.save(connectionRepo.create({ connectionKey: "google-one", driverKey: "generic-oidc", methodKind: "google", enabled: true }));
        const second = await connectionRepo.save(connectionRepo.create({ connectionKey: "google-two", driverKey: "generic-oidc", methodKind: "google", enabled: true }));
        connectionIds = [String(first.connectionId), String(second.connectionId)];
        directory = new ClientIdentityDirectoryService(
            database.getRepository(AuthExternalIdentityEntity),
            domainRepo,
            connectionRepo,
            database.getRepository(ClientUserEntity),
            { get: (key: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 7).toString("base64") : undefined } as any, { verify: async () => true } as any);
    });

    afterEach(async () => {
        await database?.close();
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    const identity = (domain: string, connection: string, subject: string, email: string): VerifiedClientIdentity => ({
        identityDomainId: domain,
        connectionId: connection,
        issuer: "https://accounts.google.com",
        subject,
        authenticatedAt: new Date(),
        registerSource: "generic-oidc",
        autoLinkEligible: true,
        canonicalIdentity: { issuer: "https://accounts.google.com", subject, proof: "google-id-token" },
        profile: { email },
    });

    const withEmailProof = (input: VerifiedClientIdentity, source = "google-id-token"): VerifiedClientIdentity => ({
        ...input,
        verifiedEmail: {
            value: String(input.profile?.email), source,
            upstreamIssuer: input.issuer, upstreamSubject: input.subject,
            observedAt: input.authenticatedAt,
            method: source === "google-id-token" ? "oidc-email-verified" : "reviewed-provider-email",
            evidenceRef: source === "google-id-token" ? "verified-google-id-token" : "reviewed-original-token",
        },
    });

    const withPhoneProof = (input: VerifiedClientIdentity, phone: string): VerifiedClientIdentity => ({
        ...input,
        verifiedPhone: { value: phone, source: "reviewed-phone", upstreamIssuer: input.issuer,
            upstreamSubject: input.subject, observedAt: input.authenticatedAt,
            method: "reviewed-current-phone-code", evidenceRef: "reviewed-phone-challenge" },
    });

    async function enableReviewedEmailLink(): Promise<void> {
        await database.getRepository(AuthIdentityDomainEntity).update({ identityDomainId: domainId }, {
            linkPolicy: {
                version: 1, trustedEmailSources: ["google-id-token", "reviewed-microsoft"],
                autoLinkEmailSources: ["google-id-token", "reviewed-microsoft"],
                trustedPhoneSources: [],
                unverifiedEmailAction: "pending",
            },
        });
    }

    async function supplierIdentity(connectionId: string, subject = "supplier-user"): Promise<VerifiedClientIdentity> {
        await database.getRepository(AuthConnectionEntity).update({ connectionId }, { integrationId: "9", publicConfig: { issuer: "https://supplier.example" } });
        return { identityDomainId: domainId, connectionId, issuer: "https://supplier.example", subject,
            authenticatedAt: new Date(), registerSource: "generic-oidc", profile: { email: "old@example.com" },
            providerAccountIdentity: { issuer: providerAccountIssuer("9", domainId), subject, proof: "provider-account" } };
    }
    it("reuses a supplier account across two paths and an email change", async () => {
        const first = await directory.resolveOrCreate(await supplierIdentity(connectionIds[0]));
        const secondIdentity = await supplierIdentity(connectionIds[1]); secondIdentity.profile = { email: "new@example.com" };
        const second = await directory.resolveOrCreate(secondIdentity);
        expect(String(first.userId)).toBe(String(second.userId));
        expect(await database.getRepository(ClientUserEntity).count()).toBe(1);
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
        expect(await database.getRepository(AuthCanonicalIdentityEntity).count()).toBe(1);
    });
    it("rejects a supplier account anchor for a different instance or subject", async () => {
        const input = await supplierIdentity(connectionIds[0]);
        await expect(directory.resolveOrCreate({ ...input, providerAccountIdentity: { ...input.providerAccountIdentity!, issuer: providerAccountIssuer("other", domainId) } })).rejects.toThrow("namespace");
        await expect(directory.resolveOrCreate({ ...input, providerAccountIdentity: { ...input.providerAccountIdentity!, subject: "other" } })).rejects.toThrow("namespace");
        expect(await database.getRepository(ClientUserEntity).count()).toBe(0);
    });
    it("persists original and supplier anchors together and refuses conflicting owners", async () => {
        const input = await supplierIdentity(connectionIds[0]);
        input.canonicalIdentity = { issuer: "https://accounts.google.com", subject: "original-google", proof: "trusted-upstream-google" };
        const first = await directory.resolveOrCreate(input);
        expect(await database.getRepository(AuthCanonicalIdentityEntity).count()).toBe(2);
        const secondInput = await supplierIdentity(connectionIds[1], "another-supplier-user");
        const second = await directory.resolveOrCreate(secondInput); expect(String(second.userId)).not.toBe(String(first.userId));
        await expect(directory.resolveOrCreate({ ...secondInput, canonicalIdentity: input.canonicalIdentity })).rejects.toThrow("Canonical identity is bound");
        expect(await database.getRepository(ClientUserEntity).count()).toBe(2);
    });

    it("keeps one user across two Google Connections and an email change", async () => {
        const first = await directory.resolveOrCreate(identity(domainId, connectionIds[0], "stable-sub", "old@example.com"));
        const second = await directory.resolveOrCreate(identity(domainId, connectionIds[1], "stable-sub", "new@example.com"));
        expect(String(second.userId)).toBe(String(first.userId));
        expect(await database.getRepository(ClientUserEntity).count()).toBe(1);
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
        expect(await database.getRepository(AuthCanonicalIdentityEntity).count()).toBe(1);
    });

    it("rejects moving a proven Google subject to another existing user", async () => {
        await directory.resolveOrCreate(identity(domainId, connectionIds[0], "stable-sub", "old@example.com"));
        const other = await directory.resolveOrCreate(identity(domainId, connectionIds[1], "other-sub", "other@example.com"));
        await expect(directory.linkVerifiedIdentity(String(other.userId), identity(domainId, connectionIds[1], "stable-sub", "new@example.com")))
            .rejects.toThrow("Canonical identity is bound to another client user");
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
    });

    it("links two reviewed Providers with the same proven email to one user", async () => {
        await enableReviewedEmailLink();
        const google = withEmailProof(identity(domainId, connectionIds[0], "google-sub", "same@gmail.com"));
        const first = await directory.resolveOrCreate(google);
        const microsoft = withEmailProof({
            ...identity(domainId, connectionIds[1], "microsoft-sub", "same@gmail.com"),
            issuer: "https://login.microsoftonline.com/tenant/v2.0", canonicalIdentity: undefined,
        }, "reviewed-microsoft");
        const second = await directory.resolveOrCreate(microsoft);
        expect(String(second.userId)).toBe(String(first.userId));
        expect(await database.getRepository(ClientUserEntity).count()).toBe(1);
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
        const aliases = await database.getRepository(AuthAccountIdentifierEntity).find();
        expect(aliases).toHaveLength(1);
        expect(aliases[0]).toMatchObject({ proofSource: "google-id-token", identifierKind: "email" });
    });

    it("keeps different proven emails separate and requires linking for an unproven same email", async () => {
        await enableReviewedEmailLink();
        const first = await directory.resolveOrCreate(withEmailProof(identity(domainId, connectionIds[0], "google-one", "one@gmail.com")));
        const second = await directory.resolveOrCreate(withEmailProof(identity(domainId, connectionIds[1], "google-two", "two@gmail.com")));
        expect(String(second.userId)).not.toBe(String(first.userId));
        const unproven = { ...identity(domainId, connectionIds[1], "unproven", "one@gmail.com"), canonicalIdentity: undefined };
        await expect(directory.resolveOrCreate(unproven)).rejects.toMatchObject({ response: { code: "link_required" } });
        expect(await database.getRepository(ClientUserEntity).count()).toBe(2);
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
    });

    it("requires independent old-account proof when the email owner has a password credential", async () => {
        await enableReviewedEmailLink();
        const first = await directory.resolveOrCreate(withEmailProof(identity(domainId, connectionIds[0], "google-owner", "owner@gmail.com")));
        const localConnectionRepo = database.getRepository(AuthConnectionEntity);
        const local = await localConnectionRepo.save(localConnectionRepo.create({ connectionKey: "local-old", driverKey: "local-password", methodKind: "password", enabled: true }));
        const identityRepo = database.getRepository(AuthExternalIdentityEntity);
        const localIdentity = await identityRepo.save(identityRepo.create({
            identityDomainId: domainId, connectionId: local.connectionId, userId: first.userId,
            issuer: "optimus://local/test-domain", subject: `client-user:${first.userId}`,
            verifiedAt: new Date(), lastAuthenticatedAt: new Date(), profileSnapshot: null,
        }));
        const credentials = database.getRepository(AuthLocalCredentialEntity);
        await credentials.save(credentials.create({
            externalIdentityId: localIdentity.externalIdentityId, passwordHash: "hash", hashVersion: 1,
            passwordChangedAt: new Date(), mustChange: false,
        }));
        const incoming = withEmailProof({
            ...identity(domainId, connectionIds[1], "microsoft-new", "owner@gmail.com"),
            issuer: "https://login.microsoftonline.com/tenant/v2.0", canonicalIdentity: undefined,
        }, "reviewed-microsoft");
        await expect(directory.resolveOrCreate(incoming)).rejects.toMatchObject({ response: { code: "link_required" } });
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
    });

    it("preserves two previously bound users when a returning Provider changes to the other's email", async () => {
        await enableReviewedEmailLink();
        const first = await directory.resolveOrCreate(withEmailProof(identity(domainId, connectionIds[0], "google-a", "a@gmail.com")));
        const second = await directory.resolveOrCreate(withEmailProof(identity(domainId, connectionIds[1], "google-b", "b@gmail.com")));
        const returning = await directory.resolveOrCreate(withEmailProof(identity(domainId, connectionIds[1], "google-b", "a@gmail.com")));
        expect(String(returning.userId)).toBe(String(second.userId));
        expect(String(returning.userId)).not.toBe(String(first.userId));
        expect(await database.getRepository(ClientUserEntity).count()).toBe(2);
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(2);
    });

    it("holds a new unclassified email claim without creating an account or login alias", async () => {
        const unverified = { ...identity(domainId, connectionIds[0], "new-upstream", "claimed@example.com"), canonicalIdentity: undefined };
        await expect(directory.resolveOrCreate(unverified)).rejects.toMatchObject({ response: { code: "link_required" } });
        expect(await database.getRepository(ClientUserEntity).count()).toBe(0);
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(0);
    });

    it("treats a proven phone as a candidate but never uses a new OTP alone to seize its old owner", async () => {
        await database.getRepository(AuthIdentityDomainEntity).update({ identityDomainId: domainId }, {
            linkPolicy: { version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: [],
                trustedPhoneSources: ["reviewed-phone"], unverifiedEmailAction: "independent" },
        });
        const first = await directory.resolveOrCreate(withPhoneProof({
            ...identity(domainId, connectionIds[0], "first-phone", ""), canonicalIdentity: undefined, profile: {},
        }, "+14155550100"));
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(1);
        await expect(directory.resolveOrCreate(withPhoneProof({
            ...identity(domainId, connectionIds[1], "second-phone", ""), canonicalIdentity: undefined, profile: {},
        }, "+14155550100"))).rejects.toMatchObject({ response: { code: "link_required" } });
        expect(await database.getRepository(ClientUserEntity).count()).toBe(1);
        expect(String((await database.getRepository(AuthAccountIdentifierEntity).find())[0].userId)).toBe(String(first.userId));
    });

    it("stops when reviewed email and phone candidates point to different users", async () => {
        await database.getRepository(AuthIdentityDomainEntity).update({ identityDomainId: domainId }, {
            linkPolicy: { version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: ["google-id-token"],
                trustedPhoneSources: ["reviewed-phone"], unverifiedEmailAction: "independent" },
        });
        await directory.resolveOrCreate(withEmailProof(identity(domainId, connectionIds[0], "email-owner", "owner@gmail.com")));
        await directory.resolveOrCreate(withPhoneProof({
            ...identity(domainId, connectionIds[1], "phone-owner", ""), canonicalIdentity: undefined, profile: {},
        }, "+14155550100"));
        const incoming = withPhoneProof(withEmailProof({
            ...identity(domainId, connectionIds[1], "new-provider", "owner@gmail.com"),
            canonicalIdentity: undefined,
        }), "+14155550100");
        await expect(directory.resolveOrCreate(incoming)).rejects.toThrow("Identifier candidates conflict");
        expect(await database.getRepository(ClientUserEntity).count()).toBe(2);
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
    });
});
