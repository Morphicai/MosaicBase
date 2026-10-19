import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Req, UseGuards } from "@nestjs/common";
import { ArticleVersionService } from "./article-version.service";
import { ArticleService } from "../article/article.service";
import { ContentMutationDto } from "../article/dto/content-command.dto";
import { JwtAuthGuard } from "../../shared/guards/auth.guard";
import { ResultData } from "../../shared/utils/result";
import { PermResource } from "../../shared/decorators/perm.decorator";

@Controller("article/:articleId/version")
@PermResource("platform:content")
@UseGuards(JwtAuthGuard)
export class ArticleVersionController {
    constructor(private readonly history: ArticleVersionService, private readonly articles: ArticleService) {}
    @Get()
    async list(@Param("articleId", ParseIntPipe) id: number) {
        return ResultData.ok(await this.history.findByArticle(id));
    }

    @Get("stats")
    async stats(@Param("articleId", ParseIntPipe) id: number) {
        return ResultData.ok(await this.history.getVersionStats(id));
    }

    @Delete("drafts/bulk")
    async removeDrafts(@Param("articleId", ParseIntPipe) id: number, @Body() input: ContentMutationDto, @Req() req: any) {
        return ResultData.ok(await this.articles.removeDraftSnapshots(id, input, String(req.user.id)));
    }

    @Get(":versionId")
    async get(@Param("articleId", ParseIntPipe) id: number, @Param("versionId", ParseIntPipe) version: number) {
        return ResultData.ok(await this.history.findOne(id, version));
    }

    @Get(":versionId/can-delete")
    async canDelete(@Param("articleId", ParseIntPipe) id: number, @Param("versionId", ParseIntPipe) version: number) {
        return ResultData.ok(await this.history.canDeleteVersion(id, version));
    }

    @Get(":versionId/compare/:targetVersionId")
    async compare(@Param("articleId", ParseIntPipe) id: number, @Param("versionId", ParseIntPipe) one: number, @Param("targetVersionId", ParseIntPipe) two: number) {
        return ResultData.ok(await this.history.compareVersions(id, one, two));
    }

    @Post(":versionId/revert")
    async revert(@Param("articleId", ParseIntPipe) id: number, @Param("versionId", ParseIntPipe) version: number, @Body() input: ContentMutationDto, @Req() req: any) {
        return ResultData.ok(await this.articles.restoreSnapshot(id, version, input, String(req.user.id)));
    }

    @Delete(":versionId")
    async remove(@Param("articleId", ParseIntPipe) id: number, @Param("versionId", ParseIntPipe) version: number, @Body() input: ContentMutationDto, @Req() req: any) {
        return ResultData.ok(await this.articles.removeSnapshot(id, version, input, String(req.user.id)));
    }

}
