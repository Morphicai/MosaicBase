export type NotificationChannel = "email" | "sms";

type BaseField = { key: string; label: string; required?: boolean };

export type NotificationConfigField = BaseField & (
    | { type: "text" | "secret" | "boolean" }
    | { type: "integer"; min?: number; max?: number }
    | { type: "select"; choices: readonly string[] }
);

export type NotificationSettings = Readonly<Record<string, string | number | boolean>>;
export type NotificationCredentials = Readonly<Record<string, string>>;
export type NotificationConnection = Readonly<{
    settings: NotificationSettings;
    credentials: NotificationCredentials;
}>;

export type NotificationPayload =
    | { channel: "email"; to: string; subject: string; text: string; html?: string }
    | { channel: "sms"; to: string; text: string }
    | { channel: "sms"; to: string; templateId: string; signature: string; variables: Readonly<Record<string, string>> };

export type NotificationAttempt = { messageId: string; signal: AbortSignal };

export type NotificationSendResult =
    | { state: "accepted"; providerMessageId: string }
    | { state: "rejected"; code: string }
    | { state: "unknown"; code: string };

export type NotificationProviderReceipt = Readonly<{
    eventId: string;
    providerMessageId: string;
    state: "accepted" | "delivered" | "failed";
    occurredAt: Date;
    code?: string;
}>;

export interface NotificationDriverDescriptor {
    key: string;
    label: string;
    channel: NotificationChannel;
    templateMode: "rendered" | "approved";
    fields: readonly NotificationConfigField[];
}

/** Drivers run in the trusted deployment. Core retains authorization, dispatch and replay control. */
export interface NotificationDriver {
    descriptor: NotificationDriverDescriptor;
    validate?(connection: NotificationConnection): void;
    /** A configured destination where the adapter presents these credentials. */
    credentialDestination?(settings: NotificationSettings): string;
    validatePurpose?(connection: NotificationConnection, purpose: "authentication" | "transactional"): void;
    check?(connection: NotificationConnection, signal: AbortSignal): Promise<void>;
    send(connection: NotificationConnection, payload: NotificationPayload, attempt: NotificationAttempt): Promise<NotificationSendResult>;
    verifyReceipt?(secret: string, rawBody: Buffer, headers: Readonly<Record<string, unknown>>): Promise<NotificationProviderReceipt | null>;
    queryReceipt?(connection: NotificationConnection, query: {
        providerMessageId: string; destination: string; submittedAt: Date; messageId: string;
    }, signal: AbortSignal): Promise<NotificationProviderReceipt | null>;
}
