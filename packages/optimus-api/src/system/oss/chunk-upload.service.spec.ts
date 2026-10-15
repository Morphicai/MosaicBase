import { mkdtempSync, rmSync, readFileSync, existsSync, symlinkSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { ChunkUploadService } from "./chunk-upload.service";
import { FileStatus } from "./enums/large-upload.enum";

describe("private chunk staging", () => {
    let root: string, service: ChunkUploadService;
    const description = { name: "asset.png", hash: "a".repeat(32), size: 6, chunkSize: 3, total: 2 };
    const upload = (index: number, bytes = index === 1 ? "abc" : "def", owner = "alice") =>
        service.upload(owner, { ...description, index, sliceBlob: Buffer.from(bytes) });
    const directory = () => join(root, "alice", description.hash + "-3");
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), "mosaic-chunk-unit-"));
        service = new ChunkUploadService({ get: (key) => key === "MOSAIC_CHUNK_UPLOAD_DIR" ? root : undefined } as any);
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it("isolates actors and resumes exact indices without writing during checks", () => {
        upload(2);
        expect(service.check("alice", description)).toEqual({ type: FileStatus.Continue, index: [2] });
        expect(service.check("bob", description)).toEqual({ type: FileStatus.Nominal, index: [] });
        expect(existsSync(join(root, "bob"))).toBe(false);
    });

    it("retries identical chunks and refuses different bytes or changed descriptions", () => {
        upload(1); upload(1);
        expect(() => upload(1, "xyz")).toThrow("Chunk bytes changed");
        expect(() => service.upload("alice", { ...description, name: "different.png", index: 2, sliceBlob: Buffer.from("def") })).toThrow("description changed");
        expect(readFileSync(join(directory(), "1"), "utf8")).toBe("abc");
    });

    it.each([
        { hash: "../../escape" }, { name: "../asset.png" }, { name: "asset.exe" },
        { name: "asset\u0000.png" }, { chunkSize: 10 * 1024 * 1024 + 1 },
        { size: 1024 * 1024 * 1024 + 1 }, { total: 1025 }, { total: 3 },
    ])("rejects unsafe or unbounded descriptions before filesystem writes (%j)", (patch) => {
        expect(() => service.upload("alice", { ...description, ...patch, index: 1, sliceBlob: Buffer.from("abc") })).toThrow();
        expect(existsSync(join(root, "alice"))).toBe(false);
    });

    it("rejects invalid chunk indices, lengths and owners before writes", () => {
        for (const index of [0, -1, 3, 1.5]) expect(() => upload(index)).toThrow("Invalid upload chunk");
        expect(() => upload(1, "long")).toThrow();
        expect(() => upload(1, "abc", "../alice")).toThrow();
        expect(existsSync(join(root, "alice"))).toBe(false);
    });

    it("rejects symlink folders and files without changing their targets", () => {
        const outside = mkdtempSync(join(tmpdir(), "mosaic-chunk-outside-"));
        try {
            symlinkSync(outside, join(root, "alice"), "dir");
            expect(() => upload(1)).toThrow();
            expect(existsSync(join(outside, description.hash + "-3"))).toBe(false);
            rmSync(join(root, "alice"));
            upload(1);
            symlinkSync(join(directory(), "1"), join(directory(), "2"));
            expect(() => upload(2)).toThrow();
            expect(readFileSync(join(directory(), "1"), "utf8")).toBe("abc");
        } finally { rmSync(outside, { recursive: true, force: true }); }
    });

    it("preserves partial chunks until complete and merges in numeric order as private bytes", async () => {
        upload(2);
        await expect(service.merge("alice", description)).rejects.toThrow("incomplete");
        expect(readFileSync(join(directory(), "2"), "utf8")).toBe("def");
        upload(1);
        expect(service.check("alice", description).type).toBe(FileStatus.Merge);
        await service.merge("alice", description);
        expect(readFileSync(join(directory(), "complete"), "utf8")).toBe("abcdef");
        expect(service.check("alice", description)).toEqual({ type: FileStatus.Existing, index: [] });
        expect(existsSync(join(directory(), "1"))).toBe(false);
        await service.merge("alice", description);
        expect(() => upload(1)).toThrow("already complete");
    });

    it("prevents overlapping merges and writes during a merge", async () => {
        upload(1); upload(2);
        const first = service.merge("alice", description);
        await expect(service.merge("alice", description)).rejects.toThrow("in progress");
        expect(() => upload(1)).toThrow("in progress");
        await first;
        expect(readFileSync(join(directory(), "complete"), "utf8")).toBe("abcdef");
    });
});
