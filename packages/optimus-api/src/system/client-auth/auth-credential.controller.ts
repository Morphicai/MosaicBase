import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../shared/utils/result";
import { WriteAuthCredentialDto } from "./dto/auth-credential.dto";
import { AuthCredentialService } from "./auth-credential.service";

@ApiTags("Auth 控制面")
@ApiBearerAuth()
@RequireSuperAdmin()
@Controller("auth/credentials")
export class AuthCredentialController {
    constructor(private readonly credentials: AuthCredentialService) {}

    @Post()
    @ApiOperation({ summary: "写入 Auth Provider Secret（仅返回 credentialRef）" })
    async create(@Body() dto: WriteAuthCredentialDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.credentials.create(dto.payload, String(req.user?.id ?? "")));
    }

    @Post(":credentialRef/rotate")
    @ApiOperation({ summary: "轮换 Auth Provider Secret（仅返回新版本元数据）" })
    async rotate(
        @Param("credentialRef") credentialRef: string,
        @Body() dto: WriteAuthCredentialDto,
        @Req() req: any,
    ): Promise<ResultData> {
        return ResultData.ok(await this.credentials.rotate(credentialRef, dto.payload, String(req.user?.id ?? "")));
    }

    @Get(":credentialRef")
    @ApiOperation({ summary: "读取 Auth Provider Secret 元数据（不返回 Secret）" })
    async metadata(@Param("credentialRef") credentialRef: string): Promise<ResultData> {
        return ResultData.ok(await this.credentials.getMetadata(credentialRef));
    }

    @Get()
    @ApiOperation({ summary: "列出 Auth Credential 摘要（不返回 Secret）" })
    async listMetadata(): Promise<ResultData> {
        return ResultData.ok(await this.credentials.listMetadata());
    }
}
