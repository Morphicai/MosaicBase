import { PermResource } from "../../../shared/decorators/perm.decorator";
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Optional, NotFoundException } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../../shared/utils/result";
import { CreateAuthIntegrationDto, ConfigureAuthIntegrationDto, SetAuthIntegrationStatusDto, ImportAuthMethodDto, CreateAuthSourceDto, ConfigureAuthSourceDto } from "./auth-provider-integration.dto";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";
import { AuthProviderIntegrationService } from "./auth-provider-integration.service";
import { DefaultBetterAuthService } from './default-better-auth.service';


@ApiTags("Auth Provider Onboarding")
@ApiBearerAuth()
@RequireSuperAdmin()
@PermResource("platform:auth")
@Controller("auth/onboarding")
export class AuthOnboardingController {
    constructor(private readonly catalogRegistry: ProviderOnboardingRegistry, private readonly managed: AuthProviderIntegrationService,
        @Optional() private readonly defaultBetterAuth?: DefaultBetterAuthService) {}

    @Post('default-better-auth')
    @HttpCode(200)
    async connectDefault(@Body() input: { makeDefault?: boolean }, @Req() req: any): Promise<ResultData> {
        if (!this.defaultBetterAuth) throw new NotFoundException('Default supplier initializer unavailable');
        return ResultData.ok(await this.defaultBetterAuth.ensure(input.makeDefault === true, String(req.user?.id || '')));
    }

    @Get("catalog")
    @ApiOperation({ summary: "列出可用 Provider onboarding catalog" })
    catalog(): ResultData {
        return ResultData.ok(this.catalogRegistry.list());
    }

    @Post("sources")
    async createSource(@Body() dto: CreateAuthSourceDto,@Req() req:any):Promise<ResultData> {
        return ResultData.ok(await this.managed.createSource(dto,String(req.user?.id??"")));
    }
    @Post("sources/:sourceType/:sourceKey/configuration")
    async configureSource(@Param("sourceType") type:string,@Param("sourceKey") key:string,@Body() dto:ConfigureAuthSourceDto,@Req() req:any):Promise<ResultData> {
        return ResultData.ok(await this.managed.configureSource(type,key,dto,String(req.user?.id??"")));
    }
    @Get("sources/:sourceType/:sourceKey/checks")
    async sourceChecks(@Param("sourceType") type:string,@Param("sourceKey") key:string):Promise<ResultData> {
        return ResultData.ok(await this.managed.checkRecords(type,key));
    }

    @Get("integrations")
    @ApiOperation({ summary: "读取 Provider Integration 健康状态" })
    async integrations(): Promise<ResultData> {
        return ResultData.ok(await this.managed.listIntegrations());
    }

    @Post("connections/:connectionKey/check")
    async checkConnection(@Param("connectionKey") key: string): Promise<ResultData> { return ResultData.ok(await this.managed.checkConnection(key)); }

    @Post("integrations")
    async createIntegration(@Body() dto: CreateAuthIntegrationDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.createIntegration(dto, String(req.user?.id ?? "")));
    }
    @Post("integrations/:integrationKey/configuration")
    async configureIntegration(@Param("integrationKey") key: string, @Body() dto: ConfigureAuthIntegrationDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.configureIntegration(key, dto, String(req.user?.id ?? "")));
    }
    @Post("integrations/:integrationKey/status")
    async integrationStatus(@Param("integrationKey") key: string, @Body() dto: SetAuthIntegrationStatusDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.setIntegrationStatus(key, dto.enabled, dto.sessionAction, String(req.user?.id ?? "")));
    }
    @Delete("integrations/:integrationKey")
    @ApiOperation({ summary: "删除没有关联用户的本地供应商来源与登录配置" })
    async deleteIntegration(@Param("integrationKey") key: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.deleteIntegration(key, String(req.user?.id ?? "")));
    }
    @Get("integrations/:integrationKey/methods")
    async methods(@Param("integrationKey") key: string): Promise<ResultData> { return ResultData.ok(await this.managed.methodDirectory(key)); }
    @Post("integrations/:integrationKey/methods/:methodKey/import")
    async importMethod(@Param("integrationKey") key: string, @Param("methodKey") method: string, @Body() dto: ImportAuthMethodDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.importMethod(key, method, dto, String(req.user?.id ?? "")));
    }

    @Get('integrations/:key/inspection')
    async inspection(@Param('key') key: string, @Req() req: any): Promise<ResultData> { return ResultData.ok(await this.managed.inspection(key, false, String(req.user?.id || ''))); }

    @Get('integrations/:key/settings')
    async settings(@Param('key') key: string): Promise<ResultData> { return ResultData.ok(await this.managed.readSettings(key)); }

    @Post('integrations/:key/settings')
    @HttpCode(200)
    async saveSettings(@Param('key') key: string, @Body() change: import('@mosaic-base/auth-provider-contract').ProviderSettingsChange, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.updateSettings(key, change, String(req.user?.id || '')));
    }

    @Post('integrations/:key/inspect')
    @HttpCode(200)
    async inspect(@Param('key') key: string, @Req() req: any): Promise<ResultData> { return ResultData.ok(await this.managed.inspection(key, true, String(req.user?.id || ''))); }

}
