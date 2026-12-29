import { createServer, Server } from "http";
import { mountGateway } from "./http-gateway";
jest.mock("../../shared/libs/log4js/log4j.util", () => ({ Logger: { log: jest.fn(), error: jest.fn() } }));

describe("Gateway HTTP credential forwarding", () => {
    let upstream: Server, gateway: Server, origin: string;
    beforeAll(async () => {
        upstream = createServer((request, response) => {
            response.setHeader("Set-Cookie", [
                "mosaic_admin_session=upstream; Path=/",
                "mosaic_embed_fixture=upstream; Path=/",
                "clientAccessToken=upstream; Path=/",
                "clientRefreshToken=upstream; Path=/",
                "authPendingLink=upstream; Path=/",
                "mosaic_locale=zh-CN; Path=/",
                "application_session=own; Path=/fixture",
                ...(request.headers["x-mosaic-portal-origin"] ? ["tossed=bad; Domain=.example.test; Path=/"] : []),
            ]);
            response
                .setHeader("Content-Type", "application/json")
                .end(
                    JSON.stringify({
                        cookie: request.headers.cookie || "",
                        authorization: request.headers.authorization || "",
                        acceptLanguage: request.headers["accept-language"] || "",
                        internalSecret: request.headers['x-mosaic-internal-secret'] || '',
                    }),
                );
        });
        await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
        const express = require("express"),
            app = express();
        mountGateway(app, {
            resolve: async (path: string) => ({
                plane: path.startsWith("/admin/")
                    ? "admin"
                    : path.startsWith("/internal/")
                    ? "internal"
                    : path.startsWith("/api/")
                    ? "publicApi"
                    : "page",
                scope: "fixture",
                serviceKey: "fixture",
                baseUrl: `http://127.0.0.1:${(upstream.address() as any).port}`,
                localPath: "/echo",
                requestId: "fixture",
                traceparent: "fixture",
                context: "fixture",
                signature: "fixture",
            }),
        } as any, undefined, {
            protocol: async () => false,
            authorizeApi: async (req: any) => req.path === "/api/fixture/authorized" ? {
                plane: "publicApi",
                scope: "fixture",
                serviceKey: "fixture",
                baseUrl: `http://127.0.0.1:${(upstream.address() as any).port}`,
                localPath: "/echo",
                requestId: "fixture",
                traceparent: "fixture",
                context: "fixture",
                signature: "fixture",
            } : undefined,
        } as any);
        gateway = app.listen(0, "127.0.0.1");
        await new Promise<void>((resolve) => gateway.once("listening", resolve));
        origin = `http://127.0.0.1:${(gateway.address() as any).port}`;
    });
    afterAll(async () => {
        await new Promise<void>((resolve) => gateway.close(() => resolve()));
        await new Promise<void>((resolve) => upstream.close(() => resolve()));
    });
    const cookies =
        "mosaic_admin_session=admin-marker; mosaic_embed_fixture=embed-marker; clientAccessToken=client-marker; clientRefreshToken=refresh-marker; application_session=own-marker; mosaic_locale=en-US";
    it('consumes the platform Internal Plane credential without forwarding it to the business backend', async () => {
        const response = await require('supertest')(origin).get('/internal/fixture/echo').set('X-Mosaic-Internal-Secret', 'owned-internal-fixture');
        expect(response.status).toBe(200);
        expect(response.body.internalSecret).toBe('');
    });
    it.each(["admin", "internal"])("does not forward browser Cookies into the %s plane", async (plane) => {
        const request = require("supertest");
        const response = await request(origin)
            .get(`/${plane}/fixture/echo`)
            .set("Cookie", cookies)
            .set("Authorization", "Bearer fixture-identity");
        expect(response.status).toBe(200);
        expect(response.body.cookie).toBe("");
        expect(response.body.authorization).toBe("Bearer fixture-identity");
        expect(response.headers["set-cookie"]).toBeUndefined();
    });
    it.each(["api/fixture/echo", "fixture/page"])(
        "keeps application/access Cookies but never admin, embed or refresh credentials for %s",
        async (path) => {
            const request = require("supertest");
            const response = await request(origin)
                .get("/" + path)
                .set("Cookie", cookies);
            expect(response.status).toBe(200);
            expect(response.body.cookie).toBe("clientAccessToken=client-marker; application_session=own-marker; mosaic_locale=en-US");
            expect(response.headers["set-cookie"]).toEqual(["application_session=own; Path=/fixture"]);
        },
    );
    it("blocks Domain= cookie tossing on non-anonymous mapped portal API routes while allowing host-only app cookies", async () => {
        const previous = process.env.MOSAIC_PORTAL_ROUTING_SECRET;
        process.env.MOSAIC_PORTAL_ROUTING_SECRET = "gateway-spec-secret";
        try {
            const response = await require("supertest")(origin)
                .get("/api/fixture/authorized")
                .set("Cookie", "mosaic_locale=zh-CN; clientAccessToken=secret")
                .set("Accept-Language", "zh-CN")
                .set("X-Mosaic-Portal-Origin", "https://shop.example.test")
                .set("X-Mosaic-Portal-Routing-Secret", "gateway-spec-secret");
            expect(response.status).toBe(200);
            expect(response.headers["cache-control"]).toBe("private, no-store");
            expect(response.headers["set-cookie"]).toEqual(["application_session=own; Path=/fixture"]);
            expect(response.body.cookie).toBe("");
            expect(response.body.acceptLanguage).toBe("");
        } finally {
            if (previous === undefined) delete process.env.MOSAIC_PORTAL_ROUTING_SECRET;
            else process.env.MOSAIC_PORTAL_ROUTING_SECRET = previous;
        }
    });
});
