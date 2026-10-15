import { BadRequestException, ConflictException, Injectable, InternalServerErrorException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as fs from "fs";
import * as path from "path";
import { randomUUID } from "crypto";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { FileStatus } from "./enums/large-upload.enum";

export interface ChunkDescription {
    name: string;
    hash: string;
    size: number;
    total: number;
    chunkSize: number;
}

const MAX_CHUNK = 10 * 1024 * 1024;
const MAX_SIZE = 1024 * 1024 * 1024;
const SUFFIXES = new Set(["zip", "rar", "tar", "mp4", "avi", "rmvb", "flv", "jpg", "jpeg", "png", "gif", "webp", "psd"]);

/** Private, owner-scoped staging. It never publishes a media object or a URL. */
@Injectable()
export class ChunkUploadService {
    private readonly root: string;
    private readonly merging = new Set<string>();

    constructor(config: ConfigService) {
        this.root = path.resolve(config.get<string>("MOSAIC_CHUNK_UPLOAD_DIR") ||
            path.join(config.get<string>("STORAGE_DATA_DIR") || path.resolve("data"), ".chunks"));
    }

    private description(input: ChunkDescription): ChunkDescription {
        if (!input || typeof input !== "object" || typeof input.name !== "string" ||
            input.name.length > 255 || /[\\/\x00-\x1f]/.test(input.name) || input.name !== path.basename(input.name) ||
            !SUFFIXES.has(path.extname(input.name).slice(1).toLowerCase()) ||
            typeof input.hash !== "string" || !/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(input.hash) ||
            !Number.isSafeInteger(input.size) || input.size < 1 || input.size > MAX_SIZE ||
            !Number.isSafeInteger(input.chunkSize) || input.chunkSize < 1 || input.chunkSize > MAX_CHUNK ||
            !Number.isSafeInteger(input.total) || input.total < 1 || input.total > 1024 ||
            input.total !== Math.ceil(input.size / input.chunkSize))
            throw new BadRequestException("Invalid upload description or size limit");
        return { name: input.name, hash: input.hash, size: input.size, total: input.total, chunkSize: input.chunkSize };
    }

    private directory(owner: string, desc: ChunkDescription): string {
        if (typeof owner !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(owner))
            throw new BadRequestException("Invalid upload owner");
        return path.join(this.root, owner, desc.hash + "-" + desc.chunkSize);
    }

    private assertDirectory(directory: string, create = false): boolean {
        const parts = [this.root, ...path.relative(this.root, directory).split(path.sep).filter(Boolean)
            .map((_, index, all) => path.join(this.root, ...all.slice(0, index + 1)))];
        for (const part of parts) {
            if (!fs.existsSync(part)) {
                if (!create) return false;
                fs.mkdirSync(part, { recursive: part === this.root, mode: 0o700 });
            }
            const stat = fs.lstatSync(part);
            if (stat.isSymbolicLink() || !stat.isDirectory()) throw new BadRequestException("Unsafe upload directory");
        }
        return true;
    }

    private readManifest(directory: string): ChunkDescription | null {
        const file = path.join(directory, "manifest.json");
        if (!fs.existsSync(file)) return null;
        this.assertFile(file);
        return this.description(JSON.parse(fs.readFileSync(file, "utf8")));
    }

    private assertFile(file: string): fs.Stats {
        const stat = fs.lstatSync(file);
        if (stat.isSymbolicLink() || !stat.isFile()) throw new BadRequestException("Unsafe upload file");
        return stat;
    }

    private matchManifest(directory: string, desc: ChunkDescription): void {
        const current = this.readManifest(directory);
        if (current && JSON.stringify(current) !== JSON.stringify(desc))
            throw new ConflictException("Upload description changed");
    }

    private safe<T>(work: () => T): T {
        try { return work(); } catch (error) {
            if (error instanceof BadRequestException || error instanceof ConflictException) throw error;
            throw new InternalServerErrorException("Upload storage is unavailable");
        }
    }

    check(owner: string, input: ChunkDescription) {
        const desc = this.description(input), directory = this.directory(owner, desc);
        return this.safe(() => {
            if (!this.assertDirectory(directory)) return { type: FileStatus.Nominal, index: [] as number[] };
            this.matchManifest(directory, desc);
            if (fs.existsSync(path.join(directory, "complete"))) {
                if (this.assertFile(path.join(directory, "complete")).size !== desc.size)
                    throw new ConflictException("Completed upload is invalid");
                return { type: FileStatus.Existing, index: [] as number[] };
            }
            const index = [] as number[];
            for (let i = 1; i <= desc.total; i++) if (fs.existsSync(path.join(directory, String(i)))) {
                const expected = Math.min(desc.chunkSize, desc.size - (i - 1) * desc.chunkSize);
                if (this.assertFile(path.join(directory, String(i))).size !== expected)
                    throw new ConflictException("Stored chunk is invalid");
                index.push(i);
            }
            return { type: index.length === desc.total ? FileStatus.Merge : index.length ? FileStatus.Continue : FileStatus.Nominal, index };
        });
    }

    upload(owner: string, input: ChunkDescription & { index: number; sliceBlob: Buffer }): void {
        const desc = this.description(input), directory = this.directory(owner, desc);
        if (!Number.isSafeInteger(input.index) || input.index < 1 || input.index > desc.total ||
            !Buffer.isBuffer(input.sliceBlob) || input.sliceBlob.length !== Math.min(desc.chunkSize, desc.size - (input.index - 1) * desc.chunkSize))
            throw new BadRequestException("Invalid upload chunk");
        this.safe(() => {
            this.assertDirectory(directory, true);
            if (this.merging.has(directory)) throw new ConflictException("Upload merge is in progress");
            this.matchManifest(directory, desc);
            if (fs.existsSync(path.join(directory, "complete"))) throw new ConflictException("Upload is already complete");
            const manifest = path.join(directory, "manifest.json");
            if (!fs.existsSync(manifest)) fs.writeFileSync(manifest, JSON.stringify(desc), { flag: "wx", mode: 0o600 });
            const file = path.join(directory, String(input.index));
            if (fs.existsSync(file)) {
                this.assertFile(file);
                if (!fs.readFileSync(file).equals(input.sliceBlob)) throw new ConflictException("Chunk bytes changed");
                return;
            }
            fs.writeFileSync(file, input.sliceBlob, { flag: "wx", mode: 0o600 });
        });
    }

    async merge(owner: string, input: ChunkDescription): Promise<void> {
        const desc = this.description(input), directory = this.directory(owner, desc);
        if (this.merging.has(directory)) throw new ConflictException("Upload merge is in progress");
        const state = this.check(owner, desc);
        if (state.type === FileStatus.Existing) return;
        if (state.type !== FileStatus.Merge) throw new ConflictException("Upload chunks are incomplete");
        this.merging.add(directory);
        const temporary = path.join(directory, ".merge-" + randomUUID());
        try {
            async function* chunks() {
                for (let i = 1; i <= desc.total; i++)
                    for await (const chunk of fs.createReadStream(path.join(directory, String(i)))) yield chunk;
            }
            await pipeline(Readable.from(chunks()), fs.createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
            if (this.assertFile(temporary).size !== desc.size) throw new ConflictException("Merged upload size is invalid");
            fs.renameSync(temporary, path.join(directory, "complete"));
            for (let i = 1; i <= desc.total; i++) fs.unlinkSync(path.join(directory, String(i)));
        } catch (error) {
            if (error instanceof ConflictException) throw error;
            throw new InternalServerErrorException("Upload merge failed");
        } finally {
            this.merging.delete(directory);
            fs.rmSync(temporary, { force: true });
        }
    }
}
