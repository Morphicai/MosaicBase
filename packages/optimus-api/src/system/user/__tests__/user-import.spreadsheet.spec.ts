import "reflect-metadata";
import { createRequire } from "module";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { compareSync } from "bcryptjs";
import { UserEntity } from "../user.entity";
import { UserService } from "../user.service";

const spreadsheet = createRequire(require.resolve("node-xlsx"))("xlsx");
const migrations = readdirSync(join(__dirname, "../../../migrations"))
    .filter(name => /^\d{13}-.+\.ts$/.test(name)).sort()
    .flatMap(name => Object.values(require(join(__dirname, "../../../migrations", name)))) as any[];
const row = (account = "import_one", phone = "", email = "") => [account, phone, email, ""];
const file = (rows: unknown[][], format: "xlsx" | "biff8" = "xlsx"): Express.Multer.File => {
    const book = spreadsheet.utils.book_new();
    spreadsheet.utils.book_append_sheet(book, spreadsheet.utils.aoa_to_sheet([["Account", "Phone", "Email", "Avatar"], ...rows]), "Users");
    const buffer = spreadsheet.write(book, { bookType: format, type: "buffer" });
    return { buffer, size: buffer.length, mimetype: format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/vnd.ms-excel" } as Express.Multer.File;
};

describe("spreadsheet account import (real workbook, migrations and SQLite)", () => {
    let db: Connection, service: UserService;
    beforeAll(async () => {
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: [UserEntity], migrations, synchronize: false });
        await db.runMigrations();
        service = new UserService(db.getRepository(UserEntity), {} as any, {} as any, {} as any,
            { get: () => "retired-shared-password" } as any, {} as any, {} as any);
    });
    beforeEach(async () => { await db.getRepository(UserEntity).clear(); });
    afterAll(async () => { await db?.close(); });

    it.each(["xlsx", "biff8"] as const)("imports %s with safe output and no shared initial credential", async format => {
        const result: any = await service.importUsers(file([row(), row("import_two")], format));
        expect(result.code).toBe(200);
        expect(result.data).toHaveLength(2);
        for (const user of result.data) {
            expect(user.password).toBeUndefined(); expect(user.salt).toBeUndefined(); expect(user.credentialVersion).toBeUndefined();
        }
        const saved = await db.getRepository(UserEntity).find({ select: ["id", "account", "password", "salt"] });
        expect(saved).toHaveLength(2);
        expect(saved[0].password).not.toBe(saved[1].password);
        for (const user of saved) expect(compareSync("retired-shared-password", user.password)).toBe(false);
    });

    it("rejects missing, disguised and oversized files before creating users", async () => {
        const good = file([row()]);
        for (const input of [undefined, { ...good, mimetype: "text/html" }, { ...good, buffer: Buffer.from("<table>not Excel</table>") },
            { ...good, size: 5 * 1024 * 1024 + 1 }])
            expect((await service.importUsers(input as any)).code).not.toBe(200);
        expect(await db.getRepository(UserEntity).count()).toBe(0);
    });

    it("rejects broken workbooks, bad fields, duplicates and oversized batches atomically", async () => {
        const broken = file([row()]); broken.buffer = Buffer.from([0x50, 0x4b, 0x03, 0x04]); broken.size = 4;
        for (const input of [broken, file([row(), row("bad")]), file([row(), row()]), file([]),
            file(Array.from({ length: 101 }, (_, i) => row("account_" + i)))])
            expect((await service.importUsers(input)).code).not.toBe(200);
        expect(await db.getRepository(UserEntity).count()).toBe(0);
    });

    it("checks actual existing phone and email fields before saving another batch", async () => {
        expect((await service.importUsers(file([row("existing_account", "13900000001", "existing@example.test")]))).code).toBe(200);
        for (const values of [row("second_account", "13900000001", "other@example.test"), row("second_account", "13900000002", "existing@example.test")])
            expect((await service.importUsers(file([values]))).code).not.toBe(200);
        expect(await db.getRepository(UserEntity).count()).toBe(1);
    });
});
