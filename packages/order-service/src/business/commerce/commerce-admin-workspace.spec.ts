import "reflect-metadata";
import { ForbiddenException } from "@nestjs/common";
import { CommerceAdminWorkspaceController } from "./commerce-admin-workspace.controller";
import { CommerceAdminController } from "./commerce.controller";
import type { CommerceAccess } from "./commerce.access";

jest.mock("node:fs/promises", () => ({
    ...jest.requireActual("node:fs/promises"),
    readFile: jest.fn(async () =>
        JSON.stringify({
            appId: "order-service",
            version: "1.0.0",
            browser: { entry: "/admin/assets/entry.js", styles: [] },
        }),
    ),
}));

jest.mock("@norejs/esmapp/app", () => ({
    createApp: ({ base, render }: { base: string; render: (ctx: { target: { address: URL }; identifierPrefix: string }) => Promise<unknown> }) => ({
        async fetch(request: { url: string }) {
            const incoming = new URL(request.url);
            const path = incoming.searchParams.get("path") ?? "/";
            const target = new URL(path, base);
            const result = await render({ target: { address: target }, identifierPrefix: "test" });
            return {
                status: 200,
                headers: new Map([["content-type", "application/json"]]),
                text: async () => JSON.stringify(result),
            };
        },
    }),
}), { virtual: true });

describe("Commerce admin single-section permissions", () => {
    const previousRequest = (globalThis as { Request?: unknown }).Request;

    beforeAll(() => {
        if (typeof globalThis.Request !== "function") {
            (globalThis as { Request?: unknown }).Request = class StubRequest {
                constructor(public readonly url: string) {}
            };
        }
    });

    afterAll(() => {
        if (previousRequest === undefined) delete (globalThis as { Request?: unknown }).Request;
        else (globalThis as { Request?: unknown }).Request = previousRequest;
    });
    const mkAccess = (allowedApps: string[]) =>
        ({
            adminApplications: jest.fn(async () => allowedApps),
            admin: jest.fn(async (appKey: string) => {
                if (!allowedApps.includes(appKey)) throw new ForbiddenException("Application access denied");
            }),
        }) as unknown as CommerceAccess;

    it("CommerceAdminController.applications allows each of the 4 permissions and rejects unauthorized or unrelated namespaces", async () => {
        const controller = new CommerceAdminController(mkAccess(["demo"]), {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
        for (const perm of [
            "order-service:order:read",
            "order-service:product:read",
            "order-service:provider:read",
            "order-service:application:write",
        ]) {
            await expect(controller.applications({ user: { id: "u1", perms: [perm] } } as never))
                .resolves.toMatchObject({ code: 200, msg: "ok", data: { items: ["demo"] } });
        }
        for (const perms of [[], ["platform:article:read"], ["other-service:order:read"]]) {
            await expect(controller.applications({ user: { id: "u1", perms } } as never))
                .rejects.toThrow(ForbiddenException);
        }
    });

    it("requires app access and read permission for recovery, then the appropriate write permission for checks", async () => {
        const recovery = { list: jest.fn(), checkRefund: jest.fn(), checkPayment: jest.fn() };
        const controller = new CommerceAdminController(mkAccess(["demo"]), {} as never, {} as never, {} as never,
            {} as never, {} as never, {} as never, {} as never, {} as never, recovery as never);
        const read = { user: { id: "admin", perms: ["order-service:order:read"] } } as never;
        await expect(controller.pendingRecovery("another-app", { kind: "payment" }, read)).rejects.toThrow(ForbiddenException);
        await expect(controller.pendingRecovery("demo", { kind: "payment" }, { user: { perms: [] } } as never))
            .rejects.toThrow(ForbiddenException);
        expect(recovery.list).not.toHaveBeenCalled();
        await controller.pendingRecovery("demo", { kind: "payment" }, read);
        expect(recovery.list).toHaveBeenCalledWith("demo", { kind: "payment" });
        await expect(controller.checkPayment("demo", "order", "attempt", read)).rejects.toThrow(ForbiddenException);
        await expect(controller.checkRefund("demo", "order", "refund", read)).rejects.toThrow(ForbiddenException);
        expect(recovery.checkPayment).not.toHaveBeenCalled();
        expect(recovery.checkRefund).not.toHaveBeenCalled();
    });

    it("CommerceAdminWorkspaceController.fragment enforces per-section permission and app.adminIds", async () => {
        const callFragment = async (path: string, perms: string[], apps = ["demo"]) => {
            const accessController = new CommerceAdminWorkspaceController(mkAccess(apps), {} as never, {} as never);
            const response = {
                statusCode: 200,
                headers: {} as Record<string, string>,
                body: "",
                status(code: number) { this.statusCode = code; return this; },
                set(headers: Record<string, string>) { this.headers = headers; return this; },
                send(body: string) { this.body = body; return this; },
            };
            await accessController.fragment(
                {
                    originalUrl: `/admin/_esmapp/fragment?path=${encodeURIComponent(path)}`,
                    headers: { "accept-language": "zh-CN" },
                    user: { id: "u1", perms },
                } as never,
                response as never,
            );
            return response;
        };

        const matrix: Array<[string, string]> = [
            ["/order", "order-service:order:read"],
            ["/product", "order-service:product:read"],
            ["/connection", "order-service:provider:read"],
            ["/settings", "order-service:application:write"],
        ];
        for (const [path, perm] of matrix) {
            const okRes = await callFragment(path, [perm]);
            expect(okRes.statusCode).toBe(200);
            for (const [otherPath] of matrix) {
                if (otherPath === path) continue;
                await expect(callFragment(otherPath, [perm])).rejects.toThrow(ForbiddenException);
            }
        }
        // Unrelated namespace and empty permissions fail on all sections.
        for (const perms of [[], ["other-service:order:read"]]) {
            for (const [path] of matrix) {
                await expect(callFragment(path, perms)).rejects.toThrow(ForbiddenException);
            }
        }
        // User outside app.adminIds cannot open /order, /product, or /connection.
        for (const [path, perm] of matrix.slice(0, 3)) {
            await expect(callFragment(path, [perm], [])).rejects.toThrow();
        }
    });
});
