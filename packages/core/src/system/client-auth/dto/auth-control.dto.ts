import { IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from "class-validator";
import { KNOWN_COMPLETION_POLICY_REFS, KNOWN_SESSION_ISSUER_REFS } from "../entities/auth-application.entity";

/** 入口域字面量:client(C 端)| admin(管理端)。两域配置物理分开,默认 client。 */
export const AUTH_ENTRY_DOMAIN_VALUES = ["client", "admin"] as const;

export class CreateAuthIdentityDomainDto {
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    domainKey: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(100)
    name: string;
}

export class UpdateAuthIdentityDomainLinkPolicyDto {
    @IsObject()
    policy: Record<string, unknown>;
}

export class ReviewAuthIdentifierDisputeDto {
    @IsIn(["no-transfer", "manual-recovery-required"])
    decision: "no-transfer" | "manual-recovery-required";
}

export class CreateAuthRealmDto {
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    realmKey: string;

    @IsString()
    @MaxLength(100)
    name: string;

    @IsString()
    identityDomainId: string;

    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;

    /** 入口域:admin 域 Realm 只服务管理端认证;缺省 client。创建后不可更改。 */
    @IsOptional()
    @IsIn(AUTH_ENTRY_DOMAIN_VALUES)
    entryDomain?: "client" | "admin";

    /** 应用归属(优先于 entryDomain):指向已注册应用行(如 partner-app);缺省 client-app。创建后不可更改。 */
    @IsOptional()
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    applicationKey?: string;

}

/** 应用注册（P2/identity-application-model）：应用是数据行，能力引用必须在注册表内。 */
export class CreateAuthApplicationDto {
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    applicationKey: string;

    @IsString()
    @MaxLength(100)
    name: string;

    @IsString()
    @IsIn([...KNOWN_SESSION_ISSUER_REFS])
    sessionIssuerRef: string;

    @IsString()
    @IsIn([...KNOWN_COMPLETION_POLICY_REFS])
    completionPolicyRef: string;
}

/** Realm runtime settings are administrator-owned; browser callers never supply them. */
export class UpdateAuthRealmDto {
    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;
}

export class CreateAuthConnectionDto {
    @IsOptional() @IsString() @MaxLength(100) displayName?: string;
    @IsOptional() @IsObject() runtimeSecret?: Record<string, string>;
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey: string;

    @IsString()
    driverKey: string;

    @IsOptional()
    @Matches(/^[a-zA-Z0-9._:-]{1,32}$/)
    methodKind?: string;

    @IsOptional()
    @IsString()
    integrationId?: string;

    @IsOptional()
    @IsString()
    @MaxLength(191)
    upstreamMethodKey?: string;

    @IsOptional()
    @IsString()
    @Matches(/^authcred_[A-Za-z0-9-]+$/)
    credentialRef?: string;

    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;

    @IsOptional()
    @IsIn(["standard", "test"])
    resourceKind?: "standard" | "test";

    // D9：方式不持标量应用归属——归属只经发布关系（绑定到应用的 Realm 入口）表达，
    // 创建时不再接收 entryDomain；「发布到哪个应用」见 bindConnection/updateBinding。
}

export class BindAuthConnectionDto {
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @IsString()
    connectionId: string;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;

    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(1000)
    displayOrder?: number;

    @IsOptional()
    @IsObject()
    bindingConfig?: Record<string, unknown>;
}

export class UpdateAuthRealmBindingDto {
    @IsOptional()
    @IsIn(["pause", "revoke"])
    sessionAction?: "pause" | "revoke";
    @IsOptional()
    @IsObject()
    bindingConfig?: Record<string, unknown>;
    @IsOptional()
    @IsBoolean()
    enabled?: boolean;

    @IsOptional()
    @IsBoolean()
    isDefault?: boolean;

    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(1000)
    displayOrder?: number;
}

export class SetAuthConnectionStatusDto {
    @IsBoolean()
    enabled: boolean;
    @IsOptional()
    @IsIn(["pause", "revoke"])
    sessionAction?: "pause" | "revoke";
}

/** Runtime Secret is write-only; omitting it preserves the current credential version. */
export class UpdateAuthConnectionConfigurationDto {
    @IsOptional() @IsString() @MaxLength(100) displayName?: string;
    @IsOptional()
    @IsObject()
    sessionPolicy?: { requireProviderLease: boolean };
    @IsOptional()
    @IsObject()
    publicConfig?: Record<string, unknown>;

    @IsOptional()
    @IsObject()
    runtimeSecret?: Record<string, unknown>;
}

/** 预绑定登记:issuer/subject 由超管从身份源管理后台(如飞书开放平台)查得后登记。 */
export class RegisterAdminIdentityDto {
    @IsString()
    @Matches(/^\d+$/, { message: "userId must be a numeric user id" })
    userId: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(64)
    connectionKey: string;

    @IsString()
    @Matches(/^https?:\/\//, { message: "issuer must be an http(s) URL" })
    @MaxLength(191)
    issuer: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(191)
    subject: string;
}

/** 创建管理端邀请:邮箱为 join key;targetUserId(激活既有账号)与 newAccount(新建账号)二选一。 */
export class CreateAdminInvitationDto {
    @IsEmail()
    @MaxLength(255)
    email: string;

    @IsOptional()
    @IsString()
    @Matches(/^\d+$/, { message: "targetUserId must be a numeric user id" })
    targetUserId?: string;

    @IsOptional()
    @IsObject()
    newAccount?: { account: string; fullName?: string };

    /** 指定 SSO 方式(connectionKey);缺省 = 仅本地密码激活路径。 */
    @IsOptional()
    @IsString()
    @MaxLength(64)
    connectionKey?: string;

    @IsOptional()
    @IsString()
    @MaxLength(63)
    locale?: string;
}

/** 受邀人确认邮箱验证码。 */
export class ConfirmAdminInvitationVerifyDto {
    @IsString()
    @Matches(/^\d{8}$/, { message: "code must be an 8-digit verification code" })
    code: string;
}

/** 受邀人本地密码激活。 */
export class ActivateAdminInvitationLocalDto {
    @IsString()
    @MinLength(6, { message: "密码至少6个字符" })
    @MaxLength(128)
    password: string;
}
