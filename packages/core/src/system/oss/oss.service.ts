import { Inject, Injectable } from "@nestjs/common";
import { Repository } from "typeorm";

import { ResultData } from "../../shared/utils/result";

import { OssEntity } from "./oss.entity";
import { FindOssDto } from "./dto/find-oss.dto";
import { FileHashCheckDto } from "./dto/large-uploadfile.dto";
import { ChunkUploadService } from "./chunk-upload.service";
import { FileCatalog } from "./file-catalog.service";
import { MEDIA_FILE_REPOSITORY } from "./media-database";

@Injectable()
export class OssService {
    constructor(
        private readonly chunks: ChunkUploadService,
        @Inject(MEDIA_FILE_REPOSITORY)
        private readonly ossRepo: Repository<OssEntity>,
        private readonly catalog: FileCatalog,
    ) {}

    async findList(search: FindOssDto): Promise<ResultData> {
        const { startDay, endDay, keyword, accessType } = search;
        // 查询串里的数字都是字符串；`size` 优先，BFF 传的是 `pageSize`，两者都认。
        const size = toBoundedInt(search.size ?? search.pageSize, 1, 100, 12);
        const page = toBoundedInt(search.page, 1, 1_000_000, 1);

        const qb = this.ossRepo
            .createQueryBuilder("oss")
            .orderBy("oss.id", "DESC")
            .skip((page - 1) * size)
            .take(size);

        if (startDay && endDay) {
            qb.andWhere("oss.createDate BETWEEN :startAt AND :endAt", {
                startAt: `${startDay} 00:00:00`,
                endAt: `${endDay} 23:59:59`,
            });
        }
        if (accessType === "public" || accessType === "private") {
            qb.andWhere("oss.accessType = :accessType", { accessType });
        }
        const kw = typeof keyword === "string" ? keyword.trim().slice(0, 100) : "";
        if (kw) {
            // 用户输入里的 % _ 是普通字符，不是通配符；转义符取 `!`，SQLite 与 MySQL 写法一致。
            const like = `%${kw.replace(/[!%_]/g, (ch) => `!${ch}`)}%`;
            qb.andWhere("(oss.originalName LIKE :like ESCAPE '!' OR oss.ossKey LIKE :like ESCAPE '!')", { like });
        }

        const [items, total] = await qb.getManyAndCount();
        return ResultData.ok({
            list: await Promise.all(items.map(item => this.catalog.project(item))),
            total,
            page,
            pageSize: size,
            totalPages: Math.max(1, Math.ceil(total / size)),
        });
    }

    checkFileExisting(file: FileHashCheckDto, owner: string): ResultData {
        return ResultData.ok(this.chunks.check(owner, file));
    }


}

function toBoundedInt(value: unknown, min: number, max: number, fallback: number): number {
    const n = Number(value);
    if (!Number.isInteger(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}
