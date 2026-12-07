import { EventEmitter } from "node:events";

export type AdminCredentialChangeReason = "password" | "recovery" | "reset" | "status" | "delete" | "logout-all";
export interface AdminCredentialChangedEvent { userId: string; reason: AdminCredentialChangeReason }

const emitter = new EventEmitter();
emitter.setMaxListeners(30);
const EVENT = "mosaic.admin-credential.changed";
const SOURCE_EVENT = "mosaic.admin-source.changed";
export interface AdminSourceChangedEvent { connectionId?: string; realmId?: string; adminIdentityId?: string }

/** Synchronous commit notification; async revocation handlers report their own failures. */
export function emitAdminCredentialChanged(userId: string, reason: AdminCredentialChangeReason): void {
    emitter.emit(EVENT, { userId: String(userId), reason } satisfies AdminCredentialChangedEvent);
}

export function onAdminCredentialChanged(listener: (event: AdminCredentialChangedEvent) => void): () => void {
    emitter.on(EVENT, listener);
    return () => { emitter.off(EVENT, listener); };
}

export function emitAdminSourceChanged(event: AdminSourceChangedEvent): void {
    emitter.emit(SOURCE_EVENT, event);
}

export function onAdminSourceChanged(listener: (event: AdminSourceChangedEvent) => void): () => void {
    emitter.on(SOURCE_EVENT, listener);
    return () => { emitter.off(SOURCE_EVENT, listener); };
}
