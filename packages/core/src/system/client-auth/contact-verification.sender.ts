import { ServiceUnavailableException } from "@nestjs/common";

export type ContactIdentifierKind = "email" | "phone";

export interface ContactVerificationSender {
    isReady(kind: ContactIdentifierKind): boolean;
    send(input: { kind: ContactIdentifierKind; to: string; code: string; expiresInSeconds: number }): Promise<void>;
    notify?(input: { kind: ContactIdentifierKind; to: string; action: "unbind" | "replace" }): Promise<void>;
}

/** A deployment must explicitly replace this provider before contact claims can begin. */
export class UnconfiguredContactVerificationSender implements ContactVerificationSender {
    isReady(): boolean { return false; }
    async send(): Promise<void> { throw new ServiceUnavailableException("Contact verification is unavailable"); }
}

export const CONTACT_VERIFICATION_SENDER = "AUTH_CONTACT_VERIFICATION_SENDER";
