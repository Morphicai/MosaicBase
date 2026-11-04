import { ServiceUnavailableException } from "@nestjs/common";

export interface AdminInvitationSendInput {
    /** 受邀邮箱(明文,仅用于投递;不回显进日志)。 */
    to: string;
    /** 完整接受链接(含一次性 token);只允许出现在邮件正文中。 */
    acceptUrl: string;
    /** 有效期(秒)。 */
    expiresInSeconds: number;
    /** 站点/后台展示名。 */
    siteName?: string;
}

export interface AdminInvitationSender {
    /** 与验证码发送器同类时方法名须错开(send/isReady 签名不同)。 */
    isInvitationReady(): boolean;
    sendInvitation(input: AdminInvitationSendInput): Promise<void>;
}

/** 未配置邮件通道时的占位实现:创建邀请即明确报错,不静默吞掉。 */
export class UnconfiguredAdminInvitationSender implements AdminInvitationSender {
    isInvitationReady(): boolean { return false; }
    async sendInvitation(): Promise<void> { throw new ServiceUnavailableException("Admin invitation delivery is unavailable: email channel is not configured"); }
}

export const ADMIN_INVITATION_SENDER = "AUTH_ADMIN_INVITATION_SENDER";
