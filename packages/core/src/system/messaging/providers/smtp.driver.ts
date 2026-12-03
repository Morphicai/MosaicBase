import { isEmail } from "class-validator";
import { Socket } from "node:net";
import nodemailer from "nodemailer";
import type {
    NotificationAttempt, NotificationConnection, NotificationDriver, NotificationDriverDescriptor, NotificationPayload, NotificationSendResult, NotificationSettings,
} from "../notification-driver";

export class SmtpNotificationDriver implements NotificationDriver {
    readonly descriptor: NotificationDriverDescriptor = {
        key: "smtp", label: "SMTP", channel: "email", templateMode: "rendered",
        fields: [
            { key: "host", label: "SMTP hostname", type: "text", required: true },
            { key: "port", label: "Port", type: "integer", min: 1, max: 65535, required: true },
            { key: "tlsMode", label: "TLS mode", type: "select", choices: ["implicit", "starttls"], required: true },
            { key: "fromAddress", label: "Sender email", type: "text", required: true },
            { key: "username", label: "SMTP username", type: "secret", required: true },
            { key: "password", label: "SMTP password", type: "secret", required: true },
        ],
    };

    validate({ settings, credentials }: NotificationConnection): void {
        if (typeof settings.host !== "string" || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(settings.host) ||
            typeof settings.fromAddress !== "string" || !isEmail(settings.fromAddress) ||
            [credentials.username, credentials.password].some(value => typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value))) {
            throw new Error("Invalid SMTP configuration");
        }
    }

    credentialDestination(settings: NotificationSettings): string {
        return `${String(settings.host).toLowerCase()}:${settings.port}:${settings.tlsMode}`;
    }

    async check(connection: NotificationConnection, signal: AbortSignal): Promise<void> {
        await this.withTransport(connection, signal, async transport => { await transport.verify(); });
    }

    async send(connection: NotificationConnection, payload: NotificationPayload, attempt: NotificationAttempt): Promise<NotificationSendResult> {
        if (payload.channel !== "email") return { state: "rejected", code: "wrong_channel" };
        if (attempt.signal.aborted) return { state: "rejected", code: "deadline_before_dispatch" };
        const from = String(connection.settings.fromAddress);
        // SMTP may return no relay ID. The RFC Message-ID identifies this submission;
        // it is not a supplier delivery receipt.
        const senderId = `<${attempt.messageId}@${from.split("@").at(-1)}>`;
        const messageId = senderId.length <= 128 ? senderId : `<${attempt.messageId}@mosaic.invalid>`;
        try {
            const result = await this.withTransport(connection, attempt.signal, transport => transport.sendMail({
                from, to: payload.to, subject: payload.subject, text: payload.text, html: payload.html, messageId,
            }));
            if (attempt.signal.aborted) return { state: "unknown", code: "smtp_deadline" };
            return result.accepted.length === 1
                ? { state: "accepted", providerMessageId: messageId }
                : { state: "rejected", code: "smtp_recipient_rejected" };
        } catch (error) {
            if (attempt.signal.aborted) return { state: "unknown", code: "smtp_deadline" };
            if (error?.responseCode >= 400 && error?.responseCode <= 599) {
                return { state: "rejected", code: `smtp_${error.responseCode}` };
            }
            return { state: "unknown", code: "smtp_transport_unknown" };
        }
    }

    private async withTransport<T>({ settings, credentials }: NotificationConnection, signal: AbortSignal,
        work: (transport: ReturnType<typeof nodemailer.createTransport>) => Promise<T>): Promise<T> {
        signal.throwIfAborted();
        const socket = new Socket();
        const abort = () => { socket.destroy(new Error("SMTP deadline")); };
        const host = String(settings.host);
        const port = Number(settings.port);
        const transport = nodemailer.createTransport({
            host, port,
            secure: settings.tlsMode === "implicit", requireTLS: settings.tlsMode === "starttls",
            // Open the socket here so cancellation also owns a pending DNS lookup or TCP dial.
            getSocket: (_options, callback) => {
                if (signal.aborted) { callback(new Error("SMTP deadline")); return; }
                const timer = setTimeout(abort, 2500);
                const onError = (error: Error) => {
                    clearTimeout(timer);
                    callback(error);
                };
                socket.once("error", onError);
                socket.connect(port, host, () => {
                    clearTimeout(timer);
                    socket.removeListener("error", onError);
                    callback(null, { connection: socket });
                });
            },
            tls: { minVersion: "TLSv1.2", rejectUnauthorized: true }, forceAuth: true,
            auth: { user: credentials.username, pass: credentials.password },
            connectionTimeout: 2500, greetingTimeout: 2500, socketTimeout: 6500,
            disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false,
        });
        signal.addEventListener("abort", abort, { once: true });
        try { return await work(transport); }
        finally {
            signal.removeEventListener("abort", abort);
            transport.close();
            socket.destroy();
        }
    }
}
