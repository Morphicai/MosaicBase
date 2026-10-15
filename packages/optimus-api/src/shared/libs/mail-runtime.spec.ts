import nodemailer from "nodemailer";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

describe("mail runtime without external delivery", () => {
    it("preserves recipient and Unicode message content through the actual transport API", async () => {
        const transport = nodemailer.createTransport({ jsonTransport: true, disableFileAccess: true, disableUrlAccess: true });
        try {
            const result = await transport.sendMail({ from: "auth@example.test", to: "reader@example.test", subject: "账号验证", text: "Synthetic code 123456" });
            const message = JSON.parse(result.message.toString());
            expect(message.to[0].address).toBe("reader@example.test");
            expect(message.subject).toBe("账号验证");
            expect(message.text).toBe("Synthetic code 123456");
        } finally { transport.close(); }
    });

    it("denies local file content and URL references with the production safety flags", async () => {
        const directory = mkdtempSync(join(tmpdir(), "mosaic-mail-content-"));
        const source = join(directory, "private.txt"); writeFileSync(source, "synthetic private content");
        const transport = nodemailer.createTransport({ jsonTransport: true, disableFileAccess: true, disableUrlAccess: true });
        try {
            const base = { from: "auth@example.test", to: "reader@example.test", subject: "Boundary check" };
            await expect(transport.sendMail({ ...base, attachments: [{ path: source }] })).rejects.toThrow(/file access/i);
            await expect(transport.sendMail({ ...base, attachments: [{ path: "https://unreachable.invalid/private" }] })).rejects.toThrow(/url access/i);
        } finally { transport.close(); rmSync(directory, { recursive: true, force: true }); }
    });
});
