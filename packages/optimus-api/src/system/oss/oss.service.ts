import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { plainToClass, classToPlain } from "class-transformer";
import { Between, Repository } from "typeorm";

import { ResultData } from "../../shared/utils/result";

import { OssEntity } from "./oss.entity";
import { FindOssDto } from "./dto/find-oss.dto";
import { FileHashCheckDto } from "./dto/large-uploadfile.dto";
import { ChunkUploadService } from "./chunk-upload.service";

@Injectable()
export class OssService {
    constructor(
        private readonly chunks: ChunkUploadService,
        @InjectRepository(OssEntity)
        private readonly ossRepo: Repository<OssEntity>,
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
            list: classToPlain(items),
            total,
            page,
            pageSize: size,
            totalPages: Math.max(1, Math.ceil(total / size)),
        });
    }

    checkFileExisting(file: FileHashCheckDto, owner: string): ResultData {
        return ResultData.ok(this.chunks.check(owner, file));
    }

    /**
     * 创建文件元数据记录（支持存储提供商信息）
     * @param fileData 文件数据
     * @returns
     */
    async createFileMetadata(fileData: Partial<OssEntity>): Promise<OssEntity> {
        const ossEntity = plainToClass(OssEntity, {
            ...fileData,
            storageProvider: fileData.storageProvider || "local",
            fileKey: fileData.fileKey || fileData.ossKey,
        });

        return await this.ossRepo.save(ossEntity);
    }

    /**
     * 更新文件元数据（包含存储提供商信息）
     * @param id 文件ID
     * @param updateData 更新数据
     * @returns
     */
    async updateFileMetadata(id: number, updateData: Partial<OssEntity>): Promise<OssEntity> {
        await this.ossRepo.update(id, updateData);
        return await this.ossRepo.findOne({ where: { id } });
    }

    /**
     * 根据存储提供商查询文件列表
     * @param storageProvider 存储提供商
     * @param search 查询条件
     * @returns
     */
    async findByStorageProvider(storageProvider: string, search: FindOssDto): Promise<ResultData> {
        const { size, page, startDay, endDay } = search;
        const where: any = { storageProvider };

        if (startDay && endDay) {
            where.createDate = Between(`${startDay} 00:00:00`, `${endDay} 23:59:59`);
        }

        const res = await this.ossRepo.findAndCount({
            order: { id: "DESC" },
            skip: size * (page - 1), // 修复分页计算错误
            take: size,
            where,
        });

        return ResultData.ok({ list: classToPlain(res[0]), total: res[1] });
    }
}

function toBoundedInt(value: unknown, min: number, max: number, fallback: number): number {
    const n = Number(value);
    if (!Number.isInteger(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}
