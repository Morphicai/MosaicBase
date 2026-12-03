import nodemailer from "nodemailer";
import { SmtpNotificationDriver } from "../providers/smtp.driver";

const config = { settings: { host: "relay.example.test", port: 587, tlsMode: "starttls", fromAddress: "sender@example.test" },
    credentials: { username: "fixture-user", password: "fixture-password" } };
const mail = { channel: "email", to: "reader@example.test", subject: "Fixture", text: "Fixture message" } as const;
const attempt = { messageId: "mosaic-id", signal: new AbortController().signal };

it("requires TLS for credentials and reports only relay acceptance", async () => {
    const close = jest.fn();
    const sendMail = jest.fn().mockResolvedValue({ accepted: [mail.to] });
    const verify = jest.fn().mockResolvedValue(true);
    const create = jest.spyOn(nodemailer, "createTransport").mockReturnValue({ close, sendMail, verify } as never);
    try {
        const driver = new SmtpNotificationDriver();
        await driver.check(config, attempt.signal);
        expect(create).toHaveBeenLastCalledWith(expect.objectContaining({
            secure: false, requireTLS: true, forceAuth: true, debug: false,
            tls: { minVersion: "TLSv1.2", rejectUnauthorized: true }, auth: { user: "fixture-user", pass: "fixture-password" },
        }));
        expect(sendMail).not.toHaveBeenCalled();
        await expect(driver.send(config, mail, attempt)).resolves.toEqual({ state: "accepted", providerMessageId: "<mosaic-id@example.test>" });
        expect(close).toHaveBeenCalledTimes(2);
        sendMail.mockRejectedValueOnce({ responseCode: 550, response: "private error" });
        await expect(driver.send(config, mail, attempt)).resolves.toEqual({ state: "rejected", code: "smtp_550" });
        sendMail.mockRejectedValueOnce(new Error("Unknown DATA result"));
        await expect(driver.send(config, mail, attempt)).resolves.toEqual({ state: "unknown", code: "smtp_transport_unknown" });
        await expect(driver.send({ ...config, settings: { ...config.settings, tlsMode: "implicit", port: 465 } }, mail, attempt))
            .resolves.toMatchObject({ state: "accepted" });
        expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ secure: true, requireTLS: false }));
    } finally { create.mockRestore(); }
});
