import { IsNotEmpty, IsString } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import { CreateOrderWithAuthDto } from "./create-order.dto";

/** 服务间代用户下单必须显式携带目标用户，不能借用调用方的用户 token。 */
export class InternalCreateOrderDto extends CreateOrderWithAuthDto {
    @ApiProperty({ description: "目标客户端用户 UID" })
    @IsString()
    @IsNotEmpty()
    uid: string;
}
