import { IsIn, IsObject, IsOptional, IsString, Matches, MaxLength } from "class-validator";

/** Clients may choose only a named Connection already bound to the Realm. */
export class BeginProviderAuthDto {
    @IsOptional()
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    connectionKey?: string;

    @IsOptional()
    @IsString()
    @MaxLength(32)
    @IsIn(['signIn', 'signUp', 'resetPassword'])
    operation?: string;

    /**
     * 应用归属声明（P2/统一链）：缺省 client-app，可声明已注册应用 key（如 partner-app）。
     * 声明 admin-app 时按管理端限流——声明不是特权，归属由服务端 Realm 行判定,不匹配即 404。
     */
    @IsOptional()
    @IsString()
    @Matches(/^[a-z][a-z0-9-]{0,63}$/)
    applicationKey?: string;
}

/**
 * 标识符优先登录发现:只接受用户输入的标识符(通常是邮箱),不接受 realmKey、
 * issuer、回调地址或任何路由参数——路由结论只能来自服务端持久化配置。
 */
export class DiscoverLoginDto {
    @IsString()
    @MaxLength(320)
    identifier!: string;
}

/** OIDC uses code/state; token-exchange Drivers (such as Supabase) use accessToken. */
export class CompleteProviderAuthDto {
    @IsOptional()
    @IsObject()
    values?: Record<string, unknown>;
    @IsOptional()
    @IsString()
    @MaxLength(4096)
    code?: string;

    @IsOptional()
    @IsString()
    @MaxLength(512)
    state?: string;

    @IsOptional()
    @IsString()
    @MaxLength(16_384)
    accessToken?: string;

    @IsOptional()
    @IsString()
    @MaxLength(128)
    transactionToken?: string;

    @IsOptional()
    @IsString()
    @MaxLength(128)
    completionTicket?: string;
}

export class NativePasswordEnrollmentDto {
    @IsOptional()
    @IsString()
    @MaxLength(50)
    username?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    email?: string;

    @IsOptional()
    @IsString()
    @MaxLength(32)
    phone?: string;

    @IsString()
    @MaxLength(1024)
    password: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    nickname?: string;
}


export class AuthAdapterActionDto {
    @IsString()
    @MaxLength(128)
    transactionToken: string;

    @IsObject()
    values: Record<string, unknown>;
}
export class CancelAuthTransactionDto {
    @IsString()
    @MaxLength(128)
    transactionToken: string;
}

/** 管理端 SSO 一次性交接票据(base64url,32 字节随机)。 */
export class AdminSsoExchangeDto {
    @IsString()
    @Matches(/^[A-Za-z0-9_-]{43}$/)
    ticket: string;
}

/** 首次登录绑定令牌:与交接票据同格式但用途隔离(kind 不同,不可互换)。 */
export class AdminSsoLinkDto {
    @IsString()
    @Matches(/^[A-Za-z0-9_-]{43}$/)
    link: string;
}
