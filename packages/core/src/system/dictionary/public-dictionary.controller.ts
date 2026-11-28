import { Controller, Get, Post, Put, Body, Param, Query } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiParam } from "@nestjs/swagger";
import { DictionaryService } from "./dictionary.service";
import { ResultData } from "../../shared/utils/result";
import { ApiResult } from "../../shared/decorators/api-result.decorator";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { DictionaryCollectionResponseDto } from "./dto/dictionary.dto";

/**
 * C端字典数据DTO
 */
class PublicDictionaryItemDto {
    key: string;
    value: any;
}

/**
 * C端创建/更新字典DTO
 */
class PublicCreateDictionaryDto {
    key: string;
    value: any;
}

@ApiTags("C端公开数据")
// 匿名放行是刻意的：这个 controller 生来就是给 C 端裸访问的，真正的门禁在
// service 层按集合 accessType 判（public_read/public_write 之外一律拒）。
// 之前漏了这个装饰器，统一守卫按管理员模式拦成 401，"公开"接口从没公开过。
@AnonymousAuth("external")
// 全局前缀已经是 /api，业务 Controller 只声明本地路径，最终入口为 /api/dictionary。
@Controller("dictionary")
export class PublicDictionaryController {
    constructor(private readonly dictionaryService: DictionaryService) {}

    @Get(":collection")
    @ApiOperation({ summary: "获取公开集合数据" })
    @ApiParam({ name: "collection", description: "集合名称" })
    @ApiResult(DictionaryCollectionResponseDto)
    async getCollection(@Param("collection") collection: string, @Query("language") language?: string): Promise<ResultData> {
        // 检查集合是否公开
        await this.dictionaryService.checkPublicAccess(collection);

        const result = await this.dictionaryService.findByCollection(collection, language);
        return ResultData.ok(result);
    }

    @Get(":collection/:key")
    @ApiOperation({ summary: "获取公开集合中的单个数据" })
    @ApiParam({ name: "collection", description: "集合名称" })
    @ApiParam({ name: "key", description: "数据键" })
    async getValue(@Param("collection") collection: string, @Param("key") key: string, @Query("language") language?: string): Promise<ResultData> {
        // 检查集合是否公开
        await this.dictionaryService.checkPublicAccess(collection);

        const result = await this.dictionaryService.getValue(collection, key, language);
        return ResultData.ok(result);
    }

    @Post(":collection")
    @ApiOperation({ summary: "在公开可写集合中创建数据" })
    @ApiParam({ name: "collection", description: "集合名称" })
    async createItem(
        @Param("collection") collection: string,
        @Body() dto: PublicCreateDictionaryDto,
    ): Promise<ResultData> {
        // 检查集合是否可写
        await this.dictionaryService.checkWriteAccess(collection);

        const result = await this.dictionaryService.create({
            collection,
            key: dto.key,
            value: dto.value,
        });

        return ResultData.ok(result);
    }

    @Put(":collection/:key")
    @ApiOperation({ summary: "更新公开可写集合中的数据" })
    @ApiParam({ name: "collection", description: "集合名称" })
    @ApiParam({ name: "key", description: "数据键" })
    async updateItem(
        @Param("collection") collection: string,
        @Param("key") key: string,
        @Body() body: { value: any },
    ): Promise<ResultData> {
        // 检查集合是否可写
        await this.dictionaryService.checkWriteAccess(collection);

        // 查找现有数据
        const existing = await this.dictionaryService["dictionaryRepository"].findOne({
            where: { collection, key },
        });

        if (!existing) {
            throw new Error("数据不存在");
        }

        const result = await this.dictionaryService.update(existing.id, {
            value: body.value,
        });

        return ResultData.ok(result);
    }
}
