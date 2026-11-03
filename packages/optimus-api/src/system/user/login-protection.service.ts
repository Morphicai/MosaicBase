import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, createHmac, randomInt } from "crypto";
import { isDeepStrictEqual } from "util";
import { createChallenge, verifySolution, Challenge, Payload } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { IAtomicCacheService } from "@mosaic-base/cache-contract";
import { ATOMIC_CACHE_SERVICE } from "../cache/cache.constants";
import { ResultData } from "../../shared/utils/result";
import { AppHttpCode } from "../../shared/enums/code.enum";

export type LoginProtection = { challengeRequired: boolean; retryAfterSeconds: number };
type StoredChallenge = { accountKey: string; challenge: Challenge };
const NS = "admin-login";
const FAILURE_WINDOW = 900;
const CHALLENGE_TTL = 300;

@Injectable()
export class LoginProtectionService {
    constructor(
        @Inject(ATOMIC_CACHE_SERVICE) private readonly state: IAtomicCacheService,
        private readonly config: ConfigService,
    ) {}

    private hash(value: string) { return createHash("sha256").update(value).digest("hex"); }
    private accountKey(account: string) { return this.hash(account.trim().toLowerCase()); }
    private secret() {
        const key = this.config.get<string>("jwt.secretkey");
        if (!key) throw new ServiceUnavailableException("Login protection is unavailable");
        return createHmac("sha256", key).update("mosaic-admin-login-altcha-v2").digest("hex");
    }

    async status(account: string): Promise<LoginProtection> {
        const failures = await this.state.get<number>(NS, "fail:" + this.accountKey(account));
        return { challengeRequired: failures.hit && failures.value >= 3, retryAfterSeconds: 0 };
    }

    /**
     * 管理域 SSO begin 的匿名限流(无账号概念,按对端地址限额)。每次 begin 都会
     * 创建一次性事务,放任刷量会污染事务存储;超限返回需等待的秒数,0 表示放行。
     */
    async beforeAdminSsoBegin(peer: string): Promise<number> {
        await this.state.requireHealthy();
        const key = "sso-begin:peer:" + this.hash(peer);
        const count = await this.state.increment(NS, key, 60);
        if (count <= 30) return 0;
        const ttl = await this.state.ttl(NS, key);
        return ttl.exists ? Math.ceil(ttl.remainingSeconds) : 1;
    }

    /**
     * 登录发现的匿名限流(按对端地址):发现应答虽只含域名路由,仍可能被用来
     * 探测平台服务企业名单;超限返回需等待的秒数,0 表示放行。
     */
    async beforeSsoDiscover(peer: string): Promise<number> {
        await this.state.requireHealthy();
        const key = "sso-discover:peer:" + this.hash(peer);
        const count = await this.state.increment(NS, key, 60);
        if (count <= 60) return 0;
        const ttl = await this.state.ttl(NS, key);
        return ttl.exists ? Math.ceil(ttl.remainingSeconds) : 1;
    }

    private async rateLimit(kind: "login" | "challenge", account: string, peer: string): Promise<number> {
        await this.state.requireHealthy();
        // The socket peer is deliberate: anonymous forwarding headers are never trusted.
        // With a BFF/proxy, this quota is shared by requests from that peer.
        let retry = 0;
        for (const [key, limit] of [[`${kind}:peer:${this.hash(peer)}`, 120], [`${kind}:account:${this.accountKey(account)}`, 10]] as const) {
            const count = await this.state.increment(NS, key, 60);
            if (count > limit) {
                const ttl = await this.state.ttl(NS, key);
                retry = Math.max(retry, ttl.exists ? Math.ceil(ttl.remainingSeconds) : 1);
            }
        }
        return retry;
    }

    private failure(code: number, protection: LoginProtection) {
        return ResultData.fail(code, "Login protection required", { protection });
    }

    async challenge(account: string, peer: string): Promise<ResultData> {
        const retryAfterSeconds = await this.rateLimit("challenge", account, peer);
        if (retryAfterSeconds) return this.failure(AppHttpCode.LOGIN_RATE_LIMITED, { challengeRequired: true, retryAfterSeconds });
        const challenge = await createChallenge({
            algorithm: "PBKDF2/SHA-256", cost: 1000, counter: randomInt(500, 1500), deriveKey,
            expiresAt: new Date(Date.now() + CHALLENGE_TTL * 1000),
            hmacSignatureSecret: this.secret(), hmacKeySignatureSecret: this.secret(),
        });
        await this.state.set(NS, "proof:" + this.hash(challenge.signature), { accountKey: this.accountKey(account), challenge }, { ttlSeconds: CHALLENGE_TTL });
        return ResultData.ok(challenge);
    }

    /** Runs before any password check. Proofs remain single-use even on a wrong password. */
    async beforeLogin(account: string, peer: string, altcha?: string): Promise<ResultData | null> {
        const retryAfterSeconds = await this.rateLimit("login", account, peer);
        const protection = await this.status(account);
        if (retryAfterSeconds) return this.failure(AppHttpCode.LOGIN_RATE_LIMITED, { ...protection, retryAfterSeconds });
        if (!protection.challengeRequired && !altcha) return null;
        if (!altcha || !await this.verify(account, altcha)) {
            return this.failure(AppHttpCode.LOGIN_CHALLENGE_REQUIRED, { challengeRequired: true, retryAfterSeconds: 0 });
        }
        return null;
    }

    private async verify(account: string, encoded: string): Promise<boolean> {
        let payload: Payload;
        try {
            if (encoded.length > 8192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
            payload = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
            if (typeof payload?.challenge?.signature !== "string" || payload.challenge.signature.length > 256 ||
                !Number.isInteger(payload.solution?.counter) || payload.solution.counter < 0 || payload.solution.counter > 0xffffffff ||
                typeof payload.solution.derivedKey !== "string" || !/^[0-9a-f]{64}$/.test(payload.solution.derivedKey)) return false;
        } catch { return false; }
        const key = "proof:" + this.hash(payload.challenge.signature);
        const stored = await this.state.get<StoredChallenge>(NS, key);
        if (!stored.hit || stored.value.accountKey !== this.accountKey(account) ||
            !isDeepStrictEqual(payload.challenge.parameters, stored.value.challenge.parameters)) return false;
        let valid = false;
        try {
            valid = (await verifySolution({ challenge: stored.value.challenge, solution: payload.solution, deriveKey,
                hmacSignatureSecret: this.secret(), hmacKeySignatureSecret: this.secret() })).verified;
        } catch { return false; }
        if (!valid) return false;
        return (await this.state.consume<StoredChallenge>(NS, key)).hit;
    }

    async failed(account: string): Promise<LoginProtection> {
        const count = await this.state.increment(NS, "fail:" + this.accountKey(account), FAILURE_WINDOW);
        return { challengeRequired: count >= 3, retryAfterSeconds: 0 };
    }

    async succeeded(account: string): Promise<void> {
        await this.state.delete(NS, "fail:" + this.accountKey(account));
    }
}
