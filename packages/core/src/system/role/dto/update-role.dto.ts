import { ApiProperty } from "@nestjs/swagger";
import { IsString, Length, IsNotEmpty, IsOptional, Matches, MaxLength } from "class-validator";

export class UpdateRoleDto {
    @ApiProperty({ description: "id" })
    @IsString({ message: "id 类型错误，正确类型 number" })
    @IsNotEmpty({ message: "id 不能为空" })
    id: string;

    @ApiProperty({ description: "角色名称", required: false })
    @IsOptional()
    @IsString({ message: "name 类型错误, 正确类型 string" })
    @Length(2, 20, { message: "name 字符长度在 2~20" })
    name?: string;

    @ApiProperty({ description: "角色备注", required: false })
    @IsOptional()
    @IsString({ message: "remark 类型错误, 正确类型 string" })
    @Length(0, 100, { message: "remark 字符长度在 0~100" })
    remark?: string;

    @ApiProperty({ description: "角色图标标识，null 表示清除，省略表示保留", required: false, nullable: true })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    @Matches(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
    icon?: string | null;
}
