import { createHmac } from "crypto";
import { verifyGiteaSignature, verifyGithubSignature, verifyGitlabToken } from "../webhook-signature";

const PAYLOAD = JSON.stringify({ ref: "refs/heads/main", repository: { full_name: "team/member-points" } });
const SECRET = "webhook-secret-value";

describe("webhook 验签", () => {
    it("Gitea:HMAC-SHA256 十六进制;篡改 payload/secret 均拒绝", () => {
        const sig = createHmac("sha256", SECRET).update(PAYLOAD).digest("hex");
        expect(verifyGiteaSignature(PAYLOAD, sig, SECRET)).toBe(true);
        expect(verifyGiteaSignature(PAYLOAD + " ", sig, SECRET)).toBe(false);
        expect(verifyGiteaSignature(PAYLOAD, sig, "other-secret")).toBe(false);
    });

    it("GitHub:sha256= 前缀形态;缺前缀/空签名拒绝", () => {
        const sig = `sha256=${createHmac("sha256", SECRET).update(PAYLOAD).digest("hex")}`;
        expect(verifyGithubSignature(PAYLOAD, sig, SECRET)).toBe(true);
        expect(verifyGithubSignature(PAYLOAD, sig.slice(7), SECRET)).toBe(false);
        expect(verifyGithubSignature(PAYLOAD, undefined, SECRET)).toBe(false);
    });

    it("GitLab:共享 token 常数时间比对;空 secret/空 token 拒绝", () => {
        expect(verifyGitlabToken(SECRET, SECRET)).toBe(true);
        expect(verifyGitlabToken("wrong", SECRET)).toBe(false);
        expect(verifyGitlabToken(SECRET, "")).toBe(false);
        expect(verifyGitlabToken("", SECRET)).toBe(false);
    });

    it("无签名不放行(不降级)", () => {
        expect(verifyGiteaSignature(PAYLOAD, undefined, SECRET)).toBe(false);
        expect(verifyGithubSignature(PAYLOAD, undefined, SECRET)).toBe(false);
        expect(verifyGitlabToken(undefined, SECRET)).toBe(false);
    });
});
