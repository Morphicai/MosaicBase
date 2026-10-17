import { ApiProperty } from "@nestjs/swagger";
import { IsString, IsNotEmpty, IsOptional, MaxLength } from "class-validator";

export class LoginUser {
    @ApiProperty({
        default: "admin",
        description: "账号",
    })
    @IsString({ message: "account 类型错误" })
    @IsNotEmpty({ message: "账号不能为空" })
    @MaxLength(255)
    readonly account: string;

    @ApiProperty({ default: "admin", description: "密码" })
    @IsString({ message: "password 类型错误" })
    @IsNotEmpty({ message: "密码不能为空" })
    readonly password: string;

    @ApiProperty({ required: false, description: "服务端要求时提交的 ALTCHA 计算证明" })
    @IsOptional()
    @IsString()
    @MaxLength(8192)
    readonly altcha?: string;
}

export class LoginChallengeDto {
    @ApiProperty({ description: "待登录账号" })
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    readonly account: string;
}
