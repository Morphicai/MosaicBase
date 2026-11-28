import { randomUUID } from "crypto";
import { createAuthenticatedClient } from "../auth";
import { getTestServerUrl, waitForTestServer } from "../setup";

/** Requires a dedicated disposable E2E server. Never run against an experience DB. */
describe("article commands (HTTP e2e)", () => {
    let client: ReturnType<typeof createAuthenticatedClient>, categoryId: number, latest: any;
    const command = () => ({ commandId: randomUUID(), expectedRevision: latest.editRevision });
    beforeAll(async () => { await waitForTestServer(); client = createAuthenticatedClient(getTestServerUrl()); });
    afterAll(async () => { if (client) { await client.logout(); client.destroy(); } });
    it("reads built-in categories and creates a dedicated category", async () => {
        const builtin = await client.get("/api/category/built-in/list");
        expect(builtin.data.some((row: any) => row.code === "news")).toBe(true);
        const created = await client.post("/api/category", { name: "Content commands", code: "content-" + randomUUID(), config: { maxCoverImages: 5, maxVersions: 15 } });
        expect(created.code).toBe(200); categoryId = Number(created.data.id);
        expect((await client.get("/api/category")).code).toBe(200);
    });
    it("creates an article and reads its acknowledged snapshot", async () => {
        const response = await client.post("/api/article", { commandId: randomUUID(), title: "Content e2e", slug: "content-" + randomUUID(), categoryId, content: "<p>Original</p>" });
        expect(response.code).toBe(200); latest = response.data;
        expect(latest.status).toBe("draft"); expect(latest.versionId).toBeGreaterThan(0);
        const article = await client.get(`/api/article/${latest.id}`);
        expect(Number(article.data.currentVersionId)).toBe(latest.versionId);
        expect(article.data.editRevision).toBe(latest.editRevision);
    });
    it("saves by appending a snapshot and replays the command once", async () => {
        const body = { ...command(), title: "Updated content", content: "<p>Updated</p>" };
        const previous = latest.versionId;
        latest = (await client.put(`/api/article/${latest.id}`, body)).data;
        expect(latest.versionId).not.toBe(previous);
        expect((await client.put(`/api/article/${latest.id}`, body)).data).toEqual(latest);
        expect((await client.get("/api/article?page=1&pageSize=10")).data.items).toBeInstanceOf(Array);
        expect((await client.get("/api/article/search?keyword=Updated")).code).toBe(200);
    });
    it("publishes the acknowledged version and withdraws it", async () => {
        latest = (await client.post(`/api/article/${latest.id}/publish`, { ...command(), versionId: latest.versionId })).data;
        expect(latest.status).toBe("published"); expect(latest.publishedVersionId).toBe(latest.versionId);
        latest = (await client.post(`/api/article/${latest.id}/archive`, command())).data;
        expect(latest.status).toBe("archived");
        expect((await client.get("/api/article/stats/summary")).data.total).toBeGreaterThan(0);
    });
    it("reads history and restores it into a new snapshot", async () => {
        const history = (await client.get(`/api/article/${latest.id}/version`)).data;
        expect(history.length).toBeGreaterThan(1);
        const old = history[history.length - 1];
        latest = (await client.post(`/api/article/${latest.id}/version/${old.id}/revert`, command())).data;
        expect(latest.versionId).not.toBe(Number(old.id));
        expect((await client.get(`/api/article/${latest.id}/version/stats`)).data.totalVersions).toBeGreaterThan(1);
    });
    it("sets and explicitly cancels a schedule using fresh acknowledgements", async () => {
        const fresh = (await client.post("/api/article", { commandId: randomUUID(), title: "Scheduled", categoryId, content: "<p>Scheduled</p>" })).data;
        const scheduledAt = new Date(Date.now() + 3600000).toISOString();
        let scheduled = (await client.put(`/api/article/${fresh.id}/schedule`, { commandId: randomUUID(), expectedRevision: fresh.editRevision, scheduledAt })).data;
        expect((await client.get(`/api/article/${fresh.id}`)).data.scheduledAt).toBeTruthy();
        expect((await client.get("/api/article/scheduled/pending")).data).toBeInstanceOf(Array);
        scheduled = (await client.put(`/api/article/${fresh.id}/schedule`, { commandId: randomUUID(), expectedRevision: scheduled.editRevision, scheduledAt: null })).data;
        expect((await client.get(`/api/article/${fresh.id}`)).data.scheduledAt).toBeNull();
        expect((await client.delete(`/api/article/${fresh.id}`, { body: { commandId: randomUUID(), expectedRevision: scheduled.editRevision } })).code).toBe(200);
    });
    it("deletes the previously published article with its captured baseline", async () => {
        expect((await client.delete(`/api/article/${latest.id}`, { body: command() })).data.available).toBe(false);
    });
});
