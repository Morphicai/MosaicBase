import { Controller, Get, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireGrant, ServiceAuth } from "../../../shared/decorators/auth.decorators";
import { ResultData } from "../../../shared/utils/result";

@ApiTags("积分服务间调用")
@ApiBearerAuth()
@Controller()
export class InternalPointsController {
    @Get("service-check")
    @ServiceAuth()
    @RequireGrant("points:grant")
    @ApiOperation({ summary: "验证服务调用方具备积分能力" })
    check(@Req() req: any): ResultData {
        return ResultData.ok({ accepted: true, caller: req.serviceIdentity?.key || null });
    }
}
