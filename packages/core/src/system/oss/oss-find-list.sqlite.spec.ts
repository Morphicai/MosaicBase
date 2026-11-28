import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { OssEntity } from "./oss.entity";
import { ChunkUploadService } from "./chunk-upload.service";
import { OssService } from "./oss.service";
import { FileCatalog } from "./file-catalog.service";
import { STORAGE_ENTITIES } from "./storage.entity";

const history = readdirSync(join(__dirname, "../../migrations"))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort()
    .flatMap((name) => Object.values(require(join(__dirname, "../../migrations", name)))) as any[];

/** 真实 schema（全部 migration）+ 真实 OssService.findList，不 mock 查询。 */
describe("OssService.findList (sqlite, real migrations)", () => {
    let database: Connection;
    let service: OssService;

    const add = (ossKey: string, accessType: "public" | "private", originalName: string | null) =>
        database.query(
            `INSERT INTO op_sys_oss (url, ossKey, thumbnail_url, size, type, location, business, user_id, user_account, storage_provider, file_key, access_type, original_name)
             VALUES ('/u', ?, '', 1, 'image/png', '', 'admin-media', '1', 'admin', 'local', ?, ?, ?)`,
            [ossKey, ossKey, accessType, originalName],
        );
    const list = async (query: Record<string, unknown>) => {
        const result: any = await service.findList(query as any);
        return result.data as { list: any[]; total: number; page: number; pageSize: number; totalPages: number };
    };

    beforeAll(async () => {
        database = await createConnection({
            name: randomUUID(),
            type: "better-sqlite3",
            database: ":memory:",
            synchronize: false,
            entities: [OssEntity, ...STORAGE_ENTITIES],
            migrations: history,
        });
        await database.runMigrations();
        service = new OssService(new ChunkUploadService({ get: () => "" } as any), database.getRepository(OssEntity), new FileCatalog(database));
        await add("1-a-__AI__-__.png", "public", "百变AI助手-封面.png");
        await add("2-b-report.pdf", "public", "季度报告.pdf");
        await add("3-c-100%_done.png", "private", "100%_done.png");
        await add("4-d-plain.png", "private", null); // 历史记录：没有原名
        for (let i = 0; i < 12; i++) await add(`9${i}-x-page-${i}.png`, "public", `page-${i}.png`);
    });
    afterAll(async () => database.close());

    it("matches the original UTF-8 name, which the storage key cannot hold", async () => {
        const r = await list({ page: 1, size: 20, keyword: "封面" });
        expect(r.list.map((x) => x.originalName)).toEqual(["百变AI助手-封面.png"]);
        expect(r.total).toBe(1);
    });

    it("still matches legacy rows by storage key when they have no original name", async () => {
        const r = await list({ page: 1, size: 20, keyword: "plain" });
        expect(r.list.map((x) => x.fileKey)).toEqual(["4-d-plain.png"]);
        expect(r.list[0].originalName).toBeNull();
    });

    it("treats % and _ in the keyword as literal characters, not wildcards", async () => {
        expect((await list({ page: 1, size: 20, keyword: "100%" })).total).toBe(1);
        expect((await list({ page: 1, size: 20, keyword: "%" })).total).toBe(1); // 只有 100%_done 含字面 %
        expect((await list({ page: 1, size: 20, keyword: "_" })).total).toBeGreaterThanOrEqual(2);
        expect((await list({ page: 1, size: 20, keyword: "no-such-file" })).total).toBe(0);
    });

    it("filters by access type", async () => {
        const privateOnly = await list({ page: 1, size: 50, accessType: "private" });
        expect(privateOnly.list.every((x) => x.accessType === "private")).toBe(true);
        expect(privateOnly.total).toBe(2);
        expect((await list({ page: 1, size: 50, accessType: "bogus" })).total).toBe(16); // 非法值忽略，不当作条件
    });

    it("paginates with pageSize (the name the admin BFF sends) and reports totals", async () => {
        const first = await list({ page: "1", pageSize: "5" });
        expect(first.list).toHaveLength(5);
        expect(first).toMatchObject({ total: 16, page: 1, pageSize: 5, totalPages: 4 });
        const last = await list({ page: "4", pageSize: "5" });
        expect(last.list).toHaveLength(1);
        const ids = new Set([...first.list, ...(await list({ page: 2, pageSize: 5 })).list].map((x) => x.id));
        expect(ids.size).toBe(10); // 翻页不重复
    });

    it("bounds nonsense paging input instead of returning everything", async () => {
        expect((await list({ page: -3, size: 99999 })).pageSize).toBe(100);
        expect((await list({ page: "abc", size: "xyz" }))).toMatchObject({ page: 1, pageSize: 12 });
    });

    it("never leaks the internal location column", async () => {
        const r = await list({ page: 1, size: 1 });
        expect(r.list[0]).not.toHaveProperty("location");
    });
});
