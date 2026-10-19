import { IsString, MinLength, MaxLength } from "class-validator";
export class RecoveryPasswordDto {
    @IsString()
    @MinLength(8)
    @MaxLength(72)
    newPassword: string;
}
