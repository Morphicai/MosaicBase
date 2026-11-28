import { ApiProperty } from "@nestjs/swagger";
import { IsString, Length, IsOptional, Matches, MaxLength } from "class-validator";

/**
 * **不含权限码**。建出来的是空角色,权限走 `PUT /role/:id/perms`
 * (`platform:permission:write`)。
 *
 * 合在一起的话,同一个端点要按请求体里有没有 menuCodes 切换所需权限码——
 * 守卫拿不到 body,判定只能下沉进 service,绕开 @Perm/@PermResource 那套声明;
 * 可达性基线按「端点 → 所需码」建立,也表达不了一个端点两个码。
 */
export class CreateRoleDto {
    @ApiProperty({ description: "角色名称" })
    @IsString({ message: "remark 类型错误, 正确类型 string" })
    @Length(2, 20, { message: "name 字符长度在 2~20" })
    name: string;

    @ApiProperty({ description: "角色备注", required: false })
    @IsString({ message: "remark 类型错误, 正确类型 string" })
    @Length(0, 100, { message: "name 字符长度在 0~100" })
    @IsOptional()
    remark?: string;

    @ApiProperty({ description: "角色图标标识，null 表示使用首字母", required: false, nullable: true })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    @Matches(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
    icon?: string | null;
}
