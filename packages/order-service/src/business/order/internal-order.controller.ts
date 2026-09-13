import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { OrderService } from "./order.service";
import { InternalCreateOrderDto } from "./dto/internal-create-order.dto";
import { ResultData } from "../../shared/utils/result";
import { RequireGrant, ServiceAuth } from "../../shared/decorators/auth.decorators";

@ApiTags("订单服务间调用")
@ApiBearerAuth()
@Controller()
export class InternalOrderController {
    constructor(private readonly orderService: OrderService) {}

    @Post("create-order")
    @HttpCode(200)
    @ServiceAuth()
    @RequireGrant("order:create")
    @ApiOperation({ summary: "服务间代用户创建订单" })
    async createOrder(@Body() dto: InternalCreateOrderDto): Promise<ResultData> {
        return this.orderService.createOrderWithAuth(dto, dto.uid);
    }
}
