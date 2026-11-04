import nodemailer from "nodemailer";
import { SmtpContactVerificationSender } from "../smtp-contact-verification.sender";
import { FakeSmsSender, UnconfiguredSmsSender } from "../providers/sms-sender";

describe("Contact verification delivery readiness", () => {
    it("does not publish email or phone delivery with absent configuration", async () => {
        const sender = new SmtpContactVerificationSender({ get: () => undefined } as any, new UnconfiguredSmsSender());
        expect(sender.isReady("email")).toBe(false);
        expect(sender.isReady("phone")).toBe(false);
        await expect(sender.send({ kind: "email", to: "user@example.com", code: "12345678", expiresInSeconds: 300 }))
            .rejects.toThrow("unavailable");
    });

    it("delivers a code and change notice only through configured adapters", async () => {
        const values: Record<string, string> = {
            AUTH_EMAIL_SMTP_HOST: "smtp.example.test", AUTH_EMAIL_SMTP_PORT: "587", AUTH_EMAIL_SMTP_USER: "user",
            AUTH_EMAIL_SMTP_PASSWORD: "secret", AUTH_EMAIL_FROM: "auth@example.test",
        };
        const sent: any[] = [];
        const close = jest.fn();
        const transport = jest.spyOn(nodemailer, "createTransport").mockReturnValue({
            sendMail: async (message: any) => { sent.push(message); return { messageId: "mail-1" }; }, close,
        } as any);
        try {
            const sms = new FakeSmsSender();
            const sender = new SmtpContactVerificationSender({ get: (key: string) => values[key] } as any, sms);
            expect(sender.isReady("email")).toBe(true);
            expect(sender.isReady("phone")).toBe(true);
            await sender.send({ kind: "email", to: "user@example.com", code: "12345678", expiresInSeconds: 300 });
            await sender.notify({ kind: "email", to: "user@example.com", action: "unbind" });
            await sender.send({ kind: "phone", to: "+14155550100", code: "87654321", expiresInSeconds: 300 });
            await sender.notify({ kind: "phone", to: "+14155550100", action: "replace" });
            expect(sent).toHaveLength(2);
            expect(sent[0].text).toContain("12345678");
            expect(sent[1].text).toContain("unbind");
            expect(sms.sent.map((item) => item.template)).toEqual(["link-phone", "account-change-notice"]);
            expect(close).toHaveBeenCalledTimes(2);
            // 默认姿势:非 secure 连接强制 STARTTLS(防降级)
            expect(transport).toHaveBeenCalledWith(expect.objectContaining({ requireTLS: true }));
        } finally { transport.mockRestore(); }
    });

    it("honours an explicit AUTH_EMAIL_SMTP_REQUIRE_TLS override for local mail sinks", async () => {
        const values: Record<string, string> = {
            AUTH_EMAIL_SMTP_HOST: "127.0.0.1", AUTH_EMAIL_SMTP_PORT: "1025", AUTH_EMAIL_SMTP_USER: "user",
            AUTH_EMAIL_SMTP_PASSWORD: "secret", AUTH_EMAIL_FROM: "auth@example.test", AUTH_EMAIL_SMTP_REQUIRE_TLS: "false",
        };
        const transport = jest.spyOn(nodemailer, "createTransport").mockReturnValue({
            sendMail: async () => ({ messageId: "mail-2" }), close: jest.fn(),
        } as any);
        try {
            const sender = new SmtpContactVerificationSender({ get: (key: string) => values[key] } as any, new FakeSmsSender());
            await sender.send({ kind: "email", to: "user@example.com", code: "12345678", expiresInSeconds: 300 });
            expect(transport).toHaveBeenCalledWith(expect.objectContaining({ requireTLS: false, secure: false, port: 1025 }));
        } finally { transport.mockRestore(); }
    });
});
