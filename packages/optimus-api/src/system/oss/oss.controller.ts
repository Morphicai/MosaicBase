import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Post, Query, Req, Res, UploadedFile, UseFilters, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Response } from "express";
import { matches } from "@mosaic-base/permission";
import { Perm, PermResource } from "../../shared/decorators/perm.decorator";
import { ClientUserAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireClientResource } from "../../shared/decorators/client-resource-policy.decorator";
import { DEFAULT_CLIENT_AUTH_REALM_KEY, DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY } from "../../shared/database/auth-bootstrap-definition";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { UserType } from "../../shared/enums/user.enum";
import { ResultData } from "../../shared/utils/result";
import { FileService } from "./file.service";
import { FileActor } from "./file-catalog.service";
import { OssService } from "./oss.service";
import { StorageConfigurationService } from "./storage-configuration.service";
import { UploadExtraParamsDto } from "./dto/upload-file-oss.dto";
import { FindOssDto } from "./dto/find-oss.dto";
import { FileHashCheckDto } from "./dto/large-uploadfile.dto";
import { MAX_UPLOAD_SIZE } from "./utils/upload-validation";
import { serveMedia } from "./serve-media";
import { StorageExceptionFilter } from "./filters/storage-exception.filter";
import { StorageHttpExceptionFilter } from "./filters/storage-http-exception.filter";

const clientPolicy = { realmKeys: [DEFAULT_CLIENT_AUTH_REALM_KEY], identityDomainKeys: [DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY], minimumStrength: 1 as const };
const adminActor = (req: any): FileActor => ({ kind: "admin", userId: String(req.user.id), account: req.user.account || "" });
const clientActor = (req: any): FileActor => ({ kind: "client", userId: req.clientUser.userId, account: req.clientUser.username || "", realm: req.clientUser.realm });

@Controller("files")
@PermResource("platform:file")
@UseFilters(StorageExceptionFilter, StorageHttpExceptionFilter)
export class OssController {
    constructor(private readonly files: FileService, private readonly list: OssService, private readonly configuration: StorageConfigurationService) {}
    @Post("upload")
    @HttpCode(200)
    @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_SIZE } }))
    async uploadFile(@UploadedFile() file: Express.Multer.File, @Body() input: UploadExtraParamsDto, @Req() req) {
        const required = { "article-image": "platform:content:write", "site-brand": "platform:document:write" }[input.purpose];
        if (input.purpose === "client-media" || (required && req.user.type !== UserType.SUPER_ADMIN && !(req.user.perms || []).some((held: string) => matches(held, required)))) throw new ForbiddenException("UPLOAD_PURPOSE_FORBIDDEN");
        return ResultData.ok([await this.files.upload(file, input, adminActor(req))]);
    }
    @Post("client-upload")
    @ClientUserAuth()
    @RequireClientResource(clientPolicy)
    @HttpCode(200)
    @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_SIZE } }))
    async clientUploadFile(@UploadedFile() file: Express.Multer.File, @Body() input: UploadExtraParamsDto, @Req() req) { return ResultData.ok([await this.files.upload(file, input, clientActor(req))]); }
    @Get("list")
    async findList(@Query() search: FindOssDto) { return this.list.findList(search); }
    @Get("health")
    @AllowAnonymous("external")
    async health() {
        const snapshot = await this.configuration.snapshot(), connection = snapshot.connections.find(item => item.storageId === snapshot.defaultStorageId);
        return ResultData.ok({ status: snapshot.status, provider: connection?.provider ?? null, healthy: snapshot.status === "ready" && connection?.health === "healthy", checkedAt: connection?.healthCheckedAt ?? null });
    }
    @Get("checkFileExisting")
    @Perm("platform:file:write")
    check(@Query() file: FileHashCheckDto, @Req() req) { return this.list.checkFileExisting(file, `admin:${req.user.id}`); }
    @Get(":id/content")
    async content(@Param("id", ParseIntPipe) id: number, @Query("variant") variant = "original", @Req() req, @Res() res: Response) { await serveMedia(await this.files.readFile(id, variant, adminActor(req)), res); }
    @Get(":id/client-content")
    @ClientUserAuth()
    @RequireClientResource(clientPolicy)
    async clientContent(@Param("id", ParseIntPipe) id: number, @Query("variant") variant = "original", @Req() req, @Res() res: Response) { await serveMedia(await this.files.readFile(id, variant, clientActor(req)), res); }
    @Delete(":id")
    async remove(@Param("id", ParseIntPipe) id: number, @Req() req) { return ResultData.ok(await this.files.delete(id, adminActor(req))); }
}
