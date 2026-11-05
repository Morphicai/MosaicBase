import { DeployAlertSender } from "./deploy-health.service";

/**
 * SMTP 告警通道(设计 D9:复用 SMTP,不另建通道)。
 * 配置沿用平台邮件环境(AUTH_EMAIL_SMTP_* / AUTH_EMAIL_FROM),
 * 收件人 DEPLOY_ALERT_TO(逗号分隔)。未配置时抛出
 * ALERT_CHANNEL_UNCONFIGURED——告警未送达必须显式暴露,不静默吞掉。
 */
export class SmtpDeployAlertSender implements DeployAlertSender {
    async send(input: { subject: string; text: string }): Promise<void> {
        const host = process.env.AUTH_EMAIL_SMTP_HOST;
        const port = Number(process.env.AUTH_EMAIL_SMTP_PORT ?? "465");
        const user = process.env.AUTH_EMAIL_SMTP_USER;
        const pass = process.env.AUTH_EMAIL_SMTP_PASSWORD;
        const from = process.env.AUTH_EMAIL_FROM;
        const to = (process.env.DEPLOY_ALERT_TO ?? "").split(",").map((s) => s.trim()).filter((s) => s.length > 0);
        if (!host || !user || !pass || !from || to.length === 0) {
            throw new Error("ALERT_CHANNEL_UNCONFIGURED");
        }
        const { createTransport } = await import("nodemailer");
        const transporter = createTransport({
            host, port, secure: port === 465,
            auth: { user, pass },
            requireTLS: port !== 465,
            disableFileAccess: true,
            disableUrlAccess: true,
        });
        try {
            await transporter.sendMail({ from, to, subject: input.subject, text: input.text });
        } finally {
            transporter.close();
        }
    }
}
