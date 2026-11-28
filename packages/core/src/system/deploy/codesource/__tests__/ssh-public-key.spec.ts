import { generateKeyPairSync, createPublicKey } from "crypto";
import { toAuthorizedKeyLine, authorizedKeyBlob } from "../ssh-public-key";

/**
 * Deploy Key 公钥形态:注册到代码宿主的通用形态是 authorized_keys 行
 * (GitHub 等只收行格式),这里锁住 wire 格式本身(RFC 4253 长度前缀串 +
 * RFC 8410 裸钥),避免格式悄悄退化回 PEM。
 */

function makeEd25519Pem() {
    return generateKeyPairSync("ed25519", {
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
}

function decodeSshWire(base64: string) {
    const wire = Buffer.from(base64, "base64");
    const algLen = wire.readUInt32BE(0);
    const alg = wire.subarray(4, 4 + algLen).toString("utf8");
    const keyLen = wire.readUInt32BE(4 + algLen);
    const raw = wire.subarray(4 + algLen + 4, 4 + algLen + 4 + keyLen);
    return { alg, raw, total: wire.length };
}

describe("ssh-public-key(authorized_keys 形态)", () => {
    it("PEM 转 ssh-ed25519 行:wire 结构与裸钥内容可回读一致", () => {
        const { publicKey } = makeEd25519Pem();
        const line = toAuthorizedKeyLine(publicKey);

        expect(line.startsWith("ssh-ed25519 ")).toBe(true);
        const [algPart, blobPart] = line.split(" ");
        expect(algPart).toBe("ssh-ed25519");

        const { alg, raw, total } = decodeSshWire(blobPart);
        expect(alg).toBe("ssh-ed25519");
        expect(raw.length).toBe(32);
        // 长度前缀串两个字段无多余字节:4+11+4+32
        expect(total).toBe(4 + 11 + 4 + 32);

        // 裸钥 = SPKI DER 去掉 RFC 8410 固定 12 字节前缀
        const der = createPublicKey(publicKey).export({ type: "spki", format: "der" });
        expect(raw.equals(der.subarray(12))).toBe(true);
    });

    it("comment 追加在行尾,不进 base64 段", () => {
        const { publicKey } = makeEd25519Pem();
        const bare = toAuthorizedKeyLine(publicKey);
        const commented = toAuthorizedKeyLine(publicKey, "demo-label");
        expect(commented).toBe(`${bare} demo-label`);
        expect(commented.split(" ")[1]).toBe(bare.split(" ")[1]);
    });

    it("非 ed25519 密钥拒绝(稳定错误码)", () => {
        const { publicKey } = generateKeyPairSync("ec", {
            namedCurve: "prime256v1",
            publicKeyEncoding: { type: "spki", format: "pem" },
            privateKeyEncoding: { type: "pkcs8", format: "pem" },
        });
        expect(() => toAuthorizedKeyLine(publicKey)).toThrow("SSH_PUBLIC_KEY_UNSUPPORTED_TYPE");
    });

    it("authorizedKeyBlob 去注释/空白,同一把 key 不同注释比较相等", () => {
        const { publicKey } = makeEd25519Pem();
        const a = toAuthorizedKeyLine(publicKey, "with-label");
        const b = `  ${toAuthorizedKeyLine(publicKey)}  `;
        expect(authorizedKeyBlob(a)).toBe(authorizedKeyBlob(b));
        expect(authorizedKeyBlob(a)).not.toContain(" ");
        expect(authorizedKeyBlob("")).toBe("");
    });
});
