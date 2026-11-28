import { Controller, Get, Param, Res, UseFilters } from "@nestjs/common";
import { Response } from "express";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { FileService } from "./file.service";
import { serveMedia } from "./serve-media";
import { StorageExceptionFilter } from "./filters/storage-exception.filter";
import { StorageHttpExceptionFilter } from "./filters/storage-http-exception.filter";

@Controller("proxy")
@UseFilters(StorageExceptionFilter, StorageHttpExceptionFilter)
export class FileProxyController {
    constructor(private readonly files: FileService) {}
    @Get("file/:fileKey(*)")
    @AllowAnonymous("external")
    async read(@Param("fileKey") key: string, @Res() res: Response) { res.setHeader("Cache-Control", "no-store"); await serveMedia(await this.files.readKey(key), res); }
}
