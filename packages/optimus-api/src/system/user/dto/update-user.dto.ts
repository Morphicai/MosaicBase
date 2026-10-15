import { ApiProperty } from "@nestjs/swagger";
import {
    IsEmail,
    IsMobilePhone,
    IsNotEmpty,
    IsArray,
    IsOptional,
    IsString,
    ValidateIf,
    MaxLength,
    IsNumberString,
} from "class-validator";

export class UpdateUserDto {
    @ApiProperty({ description: "用户编码" })
    @IsNumberString({}, { message: "id 类型错误，正确类型 string" })
    @IsNotEmpty({ message: "id 不能为空" })
    readonly id: string;

    @ApiProperty({ description: "姓名", required: false })
    @IsString({ message: "姓名类型错误" })
    @MaxLength(30)
    @IsOptional()
    readonly fullName?: string;

    @ApiProperty({ description: "手机号", required: false })
    @IsString({ message: "phoneNum 类型错误，正确类型 string" })
    @IsMobilePhone("zh-CN", { strictMode: false }, { message: "请输入正确的手机号" })
    @ValidateIf((_object, value) => value !== "")
    // @IsPhoneNumber('CH', { message: '请输入正确的手机号' })
    @IsOptional()
    readonly phoneNum?: string;

    @ApiProperty({ description: "邮箱", required: false })
    @IsString({ message: "email 类型错误，正确类型 string" })
    @IsEmail()
    @ValidateIf((_object, value) => value !== "")
    @IsOptional()
    readonly email?: string;

    @ApiProperty({ description: "头像", required: false })
    @IsString({ message: "avatar 类型错误，正确类型 string" })
    @IsOptional()
    readonly avatar?: string;

    @ApiProperty({ description: "角色 id 集合", required: false })
    @IsArray()
    @IsString({ each: true, message: "角色id集合中存在类型错误，正确类型 string[]" })
    @IsOptional()
    readonly roleIds?: string[];
}
