import { Readable } from "stream";
import { LocationKind } from "./storage.entity";

export interface ObjectAddress { objectKey: string; locationKind: LocationKind; }
export interface ObjectPut extends ObjectAddress { bytes: Buffer; contentType: string; metadata?: Record<string, string>; }
export interface ObjectHead { size: number; contentType: string; }
export class UncertainObjectWrite extends Error {
    constructor() { super("OBJECT_WRITE_RESULT_UNKNOWN"); }
}
export class UncertainObjectDelete extends Error {
    constructor() { super("OBJECT_DELETE_RESULT_UNKNOWN"); }
}
export class RejectedObjectWrite extends Error {
    constructor(public readonly status: number) { super("OBJECT_WRITE_REJECTED"); }
}
/** Physical object operations only. Platform identity, authorization and thumbnails live in FileService. */
export interface ObjectStorageDriver {
    put(input: ObjectPut): Promise<void>;
    head(input: ObjectAddress): Promise<ObjectHead>;
    getStream(input: ObjectAddress): Promise<Readable>;
    delete(input: ObjectAddress): Promise<void>;
    checkHealth?(location: LocationKind): Promise<void>;
    presignGet?(input: ObjectAddress, expiresIn: number): Promise<string>;
    destroy?(): void;
}

export function assertObjectKey(key: string): void {
    if (typeof key !== "string" || !key || key.length > 1024 || key.startsWith("/") || key.split("/").some(part => !part || part === "." || part === "..") || /[\\\x00-\x1f\x7f]/.test(key)) throw new Error("Invalid object key");
}
