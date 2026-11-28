import { ApiProperty } from "@nestjs/swagger";
import { IsArray, IsString, IsNotEmpty } from "class-validator";

/**
 * 给角色配权限。独立于 `UpdateRoleDto`——配权限归 `platform:permission:write`,
 * 改角色本体归 `platform:role:write`,是两个能力。
 *
 * 这里只做形态校验(是不是 string[])。**码合不合法、归属对不对、
 * 允不允许由这个人授予**,都在 service 里判:那些判定要读操作者身份与服务目录,
 * class-validator 拿不到。
 */
export class UpdateRolePermsDto {
    @ApiProperty({ description: "该角色应持有的权限编码全集（覆盖式，不是增量）" })
    @IsArray({ message: "menuCodes 类型错误，正确类型 string[]" })
    @IsString({ each: true, message: "权限编码组内类型错误" })
    @IsNotEmpty({ each: true, message: "权限编码不能为空" })
    menuCodes: string[];
}
