import { createHash, randomBytes, timingSafeEqual } from "crypto";

/**
 * 邀请 token:32 字节随机 + URL-safe base64;只存 SHA-256 哈希。
 * 明文只出现在邀请邮件链接中,任何 API 响应/日志不得回显。
 */
export function generateInvitationToken(): { token: string; tokenHash: string } {
    const token = randomBytes(32).toString("base64url");
    return { token, tokenHash: hashInvitationToken(token) };
}

export function hashInvitationToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

/** 恒定时间比较,防时序侧信道探测有效 token。 */
export function matchInvitationToken(token: string, tokenHash: string): boolean {
    const digest = hashInvitationToken(token);
    if (digest.length !== tokenHash.length) return false;
    return timingSafeEqual(Buffer.from(digest), Buffer.from(tokenHash));
}
