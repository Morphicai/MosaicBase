import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** OAuth 授权码（授权码 + PKCE，一次性使用）。 */
@Entity("op_oauth_authorization_code")
@Index(["code"], { unique: true })
export class OAuthAuthorizationCodeEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "id" })
    id: string;

    @Column({ name: "code", length: 128 })
    code: string;

    @Column({ name: "client_id", length: 128 })
    clientId: string;

    @Column({ name: "redirect_uri", length: 512 })
    redirectUri: string;

    @Column({ name: "user_id", length: 128 })
    userId: string;

    @Column({ name: "credential_version", type: "int" })
    credentialVersion: number;

    @Column({ name: "scopes", type: "text" })
    scopes: string;

    @Column({ name: "code_challenge", length: 128 })
    codeChallenge: string;

    @Column({ name: "code_challenge_method", length: 8 })
    codeChallengeMethod: "S256";

    @Column({ name: "expires_at", type: "bigint" })
    expiresAt: number;

    @Column({ name: "used", type: "boolean", default: false })
    used: boolean;

    @Column({ name: "grant_id", length: 128, nullable: true })
    grantId?: string;

    @Column({ name: "source_epoch", type: "text", nullable: true })
    sourceEpoch?: string;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;
}

/** OAuth refresh token（轮换 + 撤销）。 */
@Entity("op_oauth_refresh_token")
@Index(["token"], { unique: true })
@Index(["grantId"])
export class OAuthRefreshTokenEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "id" })
    id: string;

    @Column({ name: "token", length: 128 })
    token: string;

    @Column({ name: "client_id", length: 128 })
    clientId: string;

    @Column({ name: "user_id", length: 128 })
    userId: string;

    @Column({ name: "credential_version", type: "int" })
    credentialVersion: number;

    @Column({ name: "scopes", type: "text" })
    scopes: string;

    @Column({ name: "grant_id", length: 128 })
    grantId: string;

    @Column({ name: "source_epoch", type: "text", nullable: true })
    sourceEpoch?: string;

    @Column({ name: "expires_at", type: "bigint" })
    expiresAt: number;

    @Column({ name: "revoked", type: "boolean", default: false })
    revoked: boolean;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;
}

/** OAuth grant（授权授权范围，含 credentialVersion 和来源纪元快照）。 */
@Entity("op_oauth_grant")
@Index(["grantId"], { unique: true })
export class OAuthGrantEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "id" })
    id: string;

    @Column({ name: "grant_id", length: 128 })
    grantId: string;

    @Column({ name: "client_id", length: 128 })
    clientId: string;

    @Column({ name: "user_id", length: 128 })
    userId: string;

    @Column({ name: "credential_version", type: "int" })
    credentialVersion: number;

    @Column({ name: "scopes", type: "text" })
    scopes: string;

    /** 来源纪元快照（connection/binding/integration 版本）。 */
    @Column({ name: "source_epoch", type: "text", nullable: true })
    sourceEpoch?: string;

    @Column({ name: "revoked", type: "boolean", default: false })
    revoked: boolean;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;

    @Column({ name: "expires_at", type: "bigint", nullable: true })
    expiresAt?: number;
}
