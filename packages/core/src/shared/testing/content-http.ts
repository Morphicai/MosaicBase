import request from "supertest";
import { randomUUID } from "crypto";

/** Workflow fixture: explicitly read the latest baseline before a new command.
 * Concurrency, missing-precondition and retry tests use raw supertest instead.
 * This is never installed in application request handling. */
export function contentHttp(server: any) {
    const raw = request(server);
    return Object.fromEntries(["get", "post", "put", "patch", "delete"].map(method => [method, (path: string) => {
        const test: any = (raw as any)[method](path), send = test.send.bind(test), originalThen = test.then.bind(test);
        let prepared: Promise<void>;
        test.then = (yes: any, no: any) => {
            prepared ||= (async () => {
                if (!["post", "put", "delete"].includes(method) || !/^\/api\/article(?:\/|$)/.test(path)) return;
                const body = { ...(test._data || {}) };
                if (body.commandId === undefined) body.commandId = randomUUID();
                const id = /^\/api\/article\/(\d+)/.exec(path)?.[1];
                if (id && body.expectedRevision === undefined) {
                    const read: any = raw.get(`/api/article/${id}`);
                    const token = test.getHeader?.("Authorization") || test.header?.Authorization;
                    if (token) read.set("Authorization", token);
                    const result = await read;
                    if (result.status === 200) {
                        body.expectedRevision = result.body.data.editRevision;
                        if (path.endsWith("/publish") && body.versionId === undefined) body.versionId = Number(result.body.data.currentVersionId);
                    }
                }
                send(body);
            })();
            return prepared.then(() => originalThen(yes, no));
        };
        return test;
    }])) as { [K in "get" | "post" | "put" | "patch" | "delete"]: (path: string) => request.Test };
}
