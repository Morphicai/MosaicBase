import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import nodemailer from "nodemailer";
import { ContactIdentifierKind, ContactVerificationSender } from "./contact-verification.sender";
import { AdminInvitationSender, AdminInvitationSendInput } from "./admin-invitation.sender";
import { SMS_SENDER, SmsSender } from "./providers/sms-sender";

/** SMTP and SMS are delivery adapters; account ownership stays in Auth. */
@Injectable()
export class SmtpContactVerificationSender implements ContactVerificationSender, AdminInvitationSender {
    constructor(private readonly config: ConfigService, @Inject(SMS_SENDER) private readonly sms: SmsSender) {}

    isReady(kind: ContactIdentifierKind): boolean {
        if (kind === "phone") return this.sms.isReady();
        return !!(this.value("AUTH_EMAIL_SMTP_HOST") && this.value("AUTH_EMAIL_SMTP_PORT") &&
            this.value("AUTH_EMAIL_SMTP_USER") && this.value("AUTH_EMAIL_SMTP_PASSWORD") && this.value("AUTH_EMAIL_FROM"));
    }

    async send(input: { kind: ContactIdentifierKind; to: string; code: string; expiresInSeconds: number }): Promise<void> {
        if (!this.isReady(input.kind)) throw new ServiceUnavailableException("Contact verification is unavailable");
        if (input.kind === "phone") {
            await this.sms.send({ to: input.to, template: "link-phone", code: input.code, expiresInSeconds: input.expiresInSeconds });
            return;
        }
        await this.sendEmail(input.to, "Confirm your account email", `Your verification code is ${input.code}. It expires in ${Math.ceil(input.expiresInSeconds / 60)} minutes.`);
    }

    async notify(input: { kind: ContactIdentifierKind; to: string; action: "unbind" | "replace" }): Promise<void> {
        if (!this.isReady(input.kind)) throw new ServiceUnavailableException("Account change notification is unavailable");
        if (input.kind === "phone") {
            await this.sms.send({ to: input.to, template: "account-change-notice" });
            return;
        }
        await this.sendEmail(input.to, "Account contact change requested", `A request to ${input.action} this email address was made from your signed-in account. If this was not you, contact support.`);
    }

    isInvitationReady(): boolean { return this.isReady("email"); }

    /** 邀请投递复用 SMTP 通道;token 只出现在接受链接中,不写日志。 */
    async sendInvitation(input: AdminInvitationSendInput): Promise<void> {
        if (!this.isInvitationReady()) throw new ServiceUnavailableException("Admin invitation delivery is unavailable: email channel is not configured");
        const days = Math.max(1, Math.ceil(input.expiresInSeconds / 86400));
        const site = input.siteName?.trim() || "Mosaic Base";
        await this.sendEmail(
            input.to,
            `[${site}] 管理后台邀请 / Admin console invitation`,
            [
                `你受邀加入 ${site} 管理后台。`,
                `请在 ${days} 天内打开以下链接完成激活(链接只能使用一次,不要转发):`,
                input.acceptUrl,
                ``,
                `You have been invited to the ${site} admin console.`,
                `Open the link below within ${days} day(s) to activate your account (single use; do not forward):`,
                input.acceptUrl,
            ].join("\n"),
        );
    }

    private async sendEmail(to: string, subject: string, text: string): Promise<void> {
        const port = Number(this.value("AUTH_EMAIL_SMTP_PORT"));
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ServiceUnavailableException("SMTP configuration is invalid");
        const secure = this.value("AUTH_EMAIL_SMTP_SECURE") === "true" || port === 465;
        // requireTLS 默认跟随 secure(非加密连接强制 STARTTLS 防降级);本地邮件沙箱(Mailpit 等)
        // 不支持 TLS,用 AUTH_EMAIL_SMTP_REQUIRE_TLS=false 显式豁免——只在运维显式声明时放宽。
        const requireTLSOverride = this.value("AUTH_EMAIL_SMTP_REQUIRE_TLS");
        const requireTLS = requireTLSOverride === undefined ? !secure : requireTLSOverride === "true";
        const transporter = nodemailer.createTransport({
            host: this.value("AUTH_EMAIL_SMTP_HOST"), port, secure,
            requireTLS,
            disableFileAccess: true,
            disableUrlAccess: true,
            auth: { user: this.value("AUTH_EMAIL_SMTP_USER"), pass: this.value("AUTH_EMAIL_SMTP_PASSWORD") },
        });
        try {
            await transporter.sendMail({ from: this.value("AUTH_EMAIL_FROM"), to, subject, text });
        } finally {
            transporter.close();
        }
    }

    private value(name: string): string | undefined {
        const value = this.config.get<string>(name) || process.env[name];
        return typeof value === "string" && value.trim() ? value.trim() : undefined;
    }
}
