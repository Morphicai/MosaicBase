import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { NotificationDriverRegistry } from "../notification-driver.registry";
import { ResendNotificationDriver } from "../providers/resend.driver";

const email = { channel: "email", to: "receiver@example.test", subject: "Test", text: "Example" } as const;
const connection = { settings: { fromAddress: "sender@example.test" }, credentials: { apiKey: "re_fixture" } };

it("returns only a real provider receipt and sends using the connection identity", async () => {
    const request = jest.fn().mockResolvedValueOnce(new Response(JSON.stringify({ id: "vendor-001" })))
        .mockResolvedValueOnce(new Response("{}"))
        .mockResolvedValueOnce(new Response("undisclosed supplier detail", { status: 422 }));
    const registry = new NotificationDriverRegistry([new ResendNotificationDriver(request)]);
    const driver = registry.get("resend");
    const configured = registry.configure("resend", connection.settings, connection.credentials);
    const attempt = { messageId: "mosaic-id", signal: new AbortController().signal };
    await expect(driver.send(configured, email, attempt)).resolves.toEqual({ state: "accepted", providerMessageId: "vendor-001" });
    const [url, options] = request.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(options.body)).toMatchObject({ from: "sender@example.test", to: ["receiver@example.test"] });
    expect(options.headers["Idempotency-Key"]).toBe("mosaic-id");
    await expect(driver.send(configured, email, attempt)).resolves.toEqual({ state: "unknown", code: "resend_receipt_missing" });
    await expect(driver.send(configured, email, attempt)).resolves.toEqual({ state: "rejected", code: "resend_http_422" });
    expect(request).toHaveBeenCalledTimes(3);
});

it("retains the deadline while reading a body after successful response headers", async () => {
    const abort = new AbortController();
    const server = createServer((req, res) => {
        req.resume();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.flushHeaders();
    });
    const sockets = new Set<Socket>();
    server.on("connection", socket => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
    });
    await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
    let timer: NodeJS.Timeout | undefined;
    try {
        const port = (server.address() as AddressInfo).port;
        const request = jest.fn(async (_url, options) => {
            const response = await fetch(`http://127.0.0.1:${port}/emails`, options);
            timer = setTimeout(() => abort.abort(), 20);
            return response;
        });
        await expect(new ResendNotificationDriver(request).send(connection, email, {
            messageId: "attempt-stall", signal: abort.signal,
        })).resolves.toEqual({ state: "unknown", code: "resend_timeout" });
        expect(request).toHaveBeenCalledTimes(1);
    } finally {
        if (timer) clearTimeout(timer);
        for (const socket of sockets) socket.destroy();
        await new Promise<void>(resolve => { server.close(() => resolve()); });
    }
});
