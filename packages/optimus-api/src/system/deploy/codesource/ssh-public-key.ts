import { createPublicKey } from "crypto";

/**
 * Deploy Key 公钥形态转换:SPKI PEM → authorized_keys 单行(ssh-ed25519 ...)。
 *
 * 为什么需要:Deploy Key 注册的通用格式是 authorized_keys 行——GitHub 等宿主
 * 只收这一形态;Gitea 的解析器宽容(2026-11-10 真实实例实测:收 PEM 并归一化,
 * 同 key 的行形态按指纹判重命中),但四形态宿主统一输出行格式避免行为差异。
 * Node 22 crypto 不支持 openssh 编码导出(实测 generateKeyPairSync /
 * KeyObject.export 均 ERR_INVALID_ARG_VALUE),ed25519 的 SPKI DER 是
 * RFC 8410 固定 12 字节前缀加 32 字节裸公钥,按 SSH wire 格式(uint32be
 * 长度前缀串)拼行即可,零依赖。私钥保持 PKCS8 PEM 不变——OpenSSH 原生可读,
 * 供应商侧已实测可用。
 */

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const SSH_ALG = "ssh-ed25519";

function uint32be(n: number): Buffer {
    const buf = Buffer.alloc(4);
    buf.writeUInt32BE(n);
    return buf;
}

/** SPKI PEM(ed25519)→ "ssh-ed25519 <base64> [comment]"。其它密钥类型拒绝。 */
export function toAuthorizedKeyLine(pemPublicKey: string, comment?: string): string {
    const key = createPublicKey(pemPublicKey.trim());
    if (key.asymmetricKeyType !== "ed25519") {
        throw new Error("SSH_PUBLIC_KEY_UNSUPPORTED_TYPE");
    }
    const der = key.export({ type: "spki", format: "der" });
    if (der.length !== SPKI_ED25519_PREFIX.length + 32 || !der.subarray(0, SPKI_ED25519_PREFIX.length).equals(SPKI_ED25519_PREFIX)) {
        throw new Error("SSH_PUBLIC_KEY_UNEXPECTED_DER");
    }
    const raw = der.subarray(SPKI_ED25519_PREFIX.length);
    const alg = Buffer.from(SSH_ALG);
    const wire = Buffer.concat([uint32be(alg.length), alg, uint32be(raw.length), raw]);
    const line = `${SSH_ALG} ${wire.toString("base64")}`;
    return comment && comment.trim().length > 0 ? `${line} ${comment.trim()}` : line;
}

/**
 * 提取 authorized_keys 行的密钥本体(base64 段,去注释/空白),
 * 用于「同一把 key」比较——宿主回读时常丢注释,不能整行比。
 */
export function authorizedKeyBlob(line: string): string {
    return line.trim().split(/\s+/)[1] ?? "";
}
