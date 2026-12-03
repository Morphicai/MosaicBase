export type SendEmailInput = Readonly<{ to: string; subject: string; text: string; idempotencyKey: string }>;
export type SendSmsInput = Readonly<
    | { to: string; text: string; idempotencyKey: string }
    | { to: string; templateId: string; signature: string; variables: Readonly<Record<string, string>>; idempotencyKey: string }
>;

export type MessageResult = Readonly<{
    messageId: string;
    state: "received" | "accepted" | "delivered" | "failed" | "unknown";
    accepted: boolean;
}>;

export function createDirectMessagingClient<TResult = MessageResult>(
    send: (channel: "email" | "sms", input: SendEmailInput | SendSmsInput) => Promise<TResult>,
) {
    return {
        sendEmail: (input: SendEmailInput) => send("email", input),
        sendSms: (input: SendSmsInput) => send("sms", input),
    };
}
