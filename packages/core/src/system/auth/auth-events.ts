import { EventEmitter } from "node:events";

export type AdminCredentialChangeReason = "password" | "recovery" | "reset" | "status" | "delete" | "logout-all";
export interface AdminCredentialChangedEvent { userId: string; reason: AdminCredentialChangeReason }

const emitter = new EventEmitter();
emitter.setMaxListeners(30);
const EVENT = "mosaic.admin-credential.changed";

/** Synchronous commit notification; async revocation handlers report their own failures. */
export function emitAdminCredentialChanged(userId: string, reason: AdminCredentialChangeReason): void {
    emitter.emit(EVENT, { userId: String(userId), reason } satisfies AdminCredentialChangedEvent);
}

export function onAdminCredentialChanged(listener: (event: AdminCredentialChangedEvent) => void): () => void {
    emitter.on(EVENT, listener);
    return () => { emitter.off(EVENT, listener); };
}
