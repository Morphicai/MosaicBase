import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseFilters } from "@nestjs/common";
import { IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, Min } from "class-validator";
import { Type } from "class-transformer";
import { PermResource } from "../../shared/decorators/perm.decorator";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { ResultData } from "../../shared/utils/result";
import { FILE_STORAGE_PROVIDERS, FileStorageProvider } from "./interfaces/config.interface";
import { StorageLocator, StoragePurpose, StorageRuntimeOptions } from "./storage.entity";
import { ConfigurationCommit, StorageConfigurationService } from "./storage-configuration.service";
import { StorageSecret } from "./storage-credential.service";
import { StorageOperationService } from "./storage-operation.service";
import { StorageHttpExceptionFilter } from "./filters/storage-http-exception.filter";

class CreateConnectionDto {
    @IsString() key: string;
    @IsString() name: string;
    @IsIn([...FILE_STORAGE_PROVIDERS]) provider: FileStorageProvider;
    @IsObject() locator: StorageLocator;
    @IsOptional() @IsObject() runtimeOptions?: StorageRuntimeOptions;
    @IsOptional() @IsObject() credentials?: StorageSecret;
    @IsInt() @Min(0) expectedConfigRevision: number;
}
class CandidateDto {
    @IsInt() @Min(0) expectedRowRevision: number;
    @IsOptional() @IsObject() runtimeOptions?: StorageRuntimeOptions;
    @IsOptional() @IsObject() credentials?: StorageSecret;
}
class CommitDto implements ConfigurationCommit {
    @IsInt() @Min(0) expectedConfigRevision: number;
    @IsOptional() @IsString() defaultStorageId: string | null;
    @IsObject() rules: Partial<Record<StoragePurpose, string>>;
    @IsArray() changes: ConfigurationCommit["changes"];
}
class RevisionDto { @IsInt() @Min(0) expectedConfigRevision: number; }
class OperationQueryDto {
    @IsOptional() @IsUUID("4") storageId?: string;
    @IsOptional() @IsIn(["all", "unfinished", "running", "pending_cleanup", "attention", "complete"]) status?: "all" | "unfinished" | "running" | "pending_cleanup" | "attention" | "complete";
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

/** Secrets use write-only POSTs. No generic request/response logging decorator on this controller. */
@Controller("system/storage")
@PermResource("platform:storage")
@UseFilters(StorageHttpExceptionFilter)
export class StorageController {
    constructor(private readonly configuration: StorageConfigurationService, private readonly operations: StorageOperationService, private readonly audit: OperationLogService) {}
    private async mutation(action: string, req: any, target: string, work: () => Promise<unknown>) {
        try {
            const result = await work();
            const value = result && typeof result === "object" ? result as Record<string, unknown> : {};
            const ids = Object.fromEntries(["storageId", "revisionId", "operationId"].filter(key => typeof value[key] === "string" && /^[a-f0-9-]{36}$/.test(value[key] as string)).map(key => [key, value[key]]));
            const failed = value.passed === false || value.cleanupPending === true || value.complete === false;
            await this.audit.createLog({ module: "storage", action, description: `Storage ${action}`, userId: String(req.user.id), afterData: { target: ids.storageId || target, ...ids, ...(Number.isInteger(value.configRevision) ? { configRevision: value.configRevision } : {}) }, status: failed ? "failed" : "success", ...(failed ? { errorMessage: "STORAGE_CONTROL_RESULT_REQUIRES_ATTENTION" } : {}) });
            return ResultData.ok(result);
        } catch (error) {
            await this.audit.createLog({ module: "storage", action, description: `Storage ${action}`, userId: String(req.user.id), afterData: { target }, status: "failed", errorMessage: "STORAGE_CONTROL_OPERATION_FAILED" });
            throw error;
        }
    }
    @Get("configuration")
    snapshot() { return this.configuration.snapshot().then(ResultData.ok); }
    @Post("connections")
    @HttpCode(200)
    create(@Body() input: CreateConnectionDto, @Req() req) { return this.mutation("create", req, "new-connection", () => this.configuration.create(input, String(req.user.id))); }
    @Post("connections/:id/revisions")
    @HttpCode(200)
    candidate(@Param("id", ParseUUIDPipe) id: string, @Body() input: CandidateDto, @Req() req) { return this.mutation("candidate", req, id, () => this.configuration.candidate(id, input, String(req.user.id))); }
    @Post("connections/:id/revisions/:revisionId/test")
    @HttpCode(200)
    test(@Param("id", ParseUUIDPipe) id: string, @Param("revisionId", ParseUUIDPipe) revisionId: string, @Req() req) { return this.mutation("test", req, id, () => this.configuration.test(id, revisionId, String(req.user.id))); }
    @Post("configuration/commit")
    @HttpCode(200)
    commit(@Body() input: CommitDto, @Req() req) { return this.mutation("commit", req, "main", () => this.configuration.commit(input)); }
    @Delete("connections/:id")
    remove(@Param("id", ParseUUIDPipe) id: string, @Body() input: RevisionDto, @Req() req) { return this.mutation("remove", req, id, () => this.configuration.remove(id, input.expectedConfigRevision)); }
    @Get("operations")
    operationsList(@Query() query: OperationQueryDto) { return this.operations.list(query).then(ResultData.ok); }
    @Post("operations/:id/retry")
    @HttpCode(200)
    retry(@Param("id", ParseUUIDPipe) id: string, @Req() req) { return this.mutation("retry", req, id, () => this.operations.cleanup(id, true)); }
}
