import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { CodeSourceService } from "../code-source.service";
import { CodeSourceEntity } from "../../entities/code-source.entity";

function fakeSecrets() {
    const store = new Map<string, string>();
    return {
        service: {
            resolve: async (ref: string, env: string) => {
                const value = store.get(`${ref}|${env}`);
                if (value === undefined) throw new NotFoundException("SECRET_NOT_FOUND");
                return value;
            },
            writeInternal: async (ref: string, env: string, value: string) => { store.set(`${ref}|${env}`, value); return { version: 1 }; },
        } as never,
    };
}

const createLog = jest.fn(async () => null);
const logService = { createLog } as never;
const actor = { id: "1" };

describe("CodeSourceService.update", () => {
    let connection: Connection;
    let service: CodeSourceService;

    beforeEach(async () => {
        connection = await createConnection({ name: `code-source-update-${Date.now()}-${Math.random()}`, type: "better-sqlite3",
            database: ":memory:", entities: [CodeSourceEntity], synchronize: true });
        createLog.mockClear();
        service = new CodeSourceService(connection.getRepository(CodeSourceEntity) as never, fakeSecrets().service, logService);
    });
    afterEach(async () => { await connection?.close(); });

    it("renames and moves a manual source while keeping one address per kind", async () => {
        await service.create(actor, { name: "web", kind: "git-url", config: { releaseAddress: "https://git.example.com/org/web.git" } });
        const other = await service.create(actor, { name: "docs", kind: "git-url", config: { releaseAddress: "https://git.example.com/org/docs.git" } });
        createLog.mockClear();
        expect(await service.update(actor, other.codeSourceId, {})).toMatchObject({ name: "docs", config: { releaseAddress: "https://git.example.com/org/docs.git" } });
        expect(createLog).not.toHaveBeenCalled();

        const updated = await service.update(actor, other.codeSourceId, { name: "handbook", address: "https://git.example.com/org/handbook.git" });
        expect(updated).toMatchObject({ codeSourceId: other.codeSourceId, name: "handbook", config: { releaseAddress: "https://git.example.com/org/handbook.git" } });
        expect(createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "code-source-update", afterData: { target: "handbook", kind: "git-url", addressChanged: true } }));

        await expect(service.update(actor, other.codeSourceId, { name: "web" })).rejects.toThrow("CODE_SOURCE_NAME_TAKEN");
        await expect(service.update(actor, other.codeSourceId, { name: "Not A Slug" })).rejects.toThrow("INVALID_CODE_SOURCE_NAME");
        await expect(service.update(actor, other.codeSourceId, { address: "https://git.example.com/org/web.git" })).rejects.toThrow("RELEASE_SOURCE_EXISTS");
        await expect(service.update(actor, other.codeSourceId, { address: "not a url" })).rejects.toThrow();
        expect(await service.get(other.codeSourceId)).toMatchObject({ name: "handbook", configJson: JSON.stringify({ releaseAddress: "https://git.example.com/org/handbook.git" }) });
    });

    it("compares image sources by repository and refuses to edit a managed source", async () => {
        const image = await service.create(actor, { name: "api", kind: "image", config: { releaseAddress: "ghcr.io/org/api:v1" } });
        await service.create(actor, { name: "api-old", kind: "image", config: { releaseAddress: "ghcr.io/org/legacy:v1" } });
        expect(await service.update(actor, image.codeSourceId, { address: "ghcr.io/org/api:v2" }))
            .toMatchObject({ config: { releaseAddress: "ghcr.io/org/api:v2" } });
        await expect(service.update(actor, image.codeSourceId, { address: "ghcr.io/org/legacy:v9" })).rejects.toThrow("RELEASE_SOURCE_EXISTS");

        const managed = await service.create(actor, { name: "bound", kind: "git-url", config: { releaseAddress: "https://git.example.com/org/bound.git" } });
        await connection.getRepository(CodeSourceEntity).update({ codeSourceId: managed.codeSourceId }, { managedRepositoryId: "42" });
        await expect(service.update(actor, managed.codeSourceId, { name: "renamed" })).rejects.toThrow("CODE_SOURCE_MANAGED");
        await expect(service.update(actor, "999999", { name: "missing" })).rejects.toThrow("CODE_SOURCE_NOT_FOUND");
    });
});
