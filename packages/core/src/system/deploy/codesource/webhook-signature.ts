import { createHmac, timingSafeEqual } from "crypto";

/**
 * 代码源 webhook 验签(openspec code-source-integration:
 * 「webhook 验签 SHALL 执行」)。三家签名形态:
 *
 * - Gitea/Forgejo:X-Gitea-Signature = HMAC-SHA256(payload, secret) 十六进制
 * - GitHub:X-Hub-Signature-256 = "sha256=<hex>"
 * - GitLab:X-Gitlab-Token = 共享密钥明文比对
 *
 * 全部常数时间比较;secret 来自密钥管理(webhook secret 回传入库),
 * 不落日志。验签失败一律拒绝,不降级为「无签名放行」。
 */

function safeEqualHex(a: string, b: string): boolean {
    const bufA = Buffer.from(a, "hex");
    const bufB = Buffer.from(b, "hex");
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
}

function safeEqualString(a: string, b: string): boolean {
    const bufA = Buffer.from(a, "utf8");
    const bufB = Buffer.from(b, "utf8");
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
}

export function verifyGiteaSignature(payload: string, signature: string | undefined, secret: string): boolean {
    if (!signature || !secret) return false;
    const expected = createHmac("sha256", secret).update(payload).digest("hex");
    return safeEqualHex(expected, signature);
}

export function verifyGithubSignature(payload: string, signature: string | undefined, secret: string): boolean {
    if (!signature || !secret || !signature.startsWith("sha256=")) return false;
    const expected = createHmac("sha256", secret).update(payload).digest("hex");
    return safeEqualHex(expected, signature.slice("sha256=".length));
}

export function verifyGitlabToken(token: string | undefined, secret: string): boolean {
    if (!token || !secret) return false;
    return safeEqualString(token, secret);
}
