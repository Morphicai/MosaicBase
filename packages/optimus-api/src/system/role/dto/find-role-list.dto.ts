import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString } from "class-validator";

import { ReqListQuery } from "../../../shared/utils/req-list-query";

export class FindRoleListDto extends ReqListQuery {
    @IsOptional()
    declare page: number;

    @IsOptional()
    declare size: number;

    @ApiProperty({ description: "角色名称", required: false })
    @IsOptional()
    @IsString()
    name?: string;
}
