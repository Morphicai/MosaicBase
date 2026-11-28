import { IsEmail, IsOptional, IsString, MaxLength, ValidateIf } from "class-validator";

/** Contact information only; no identity/role/status selectors. Empty values clear a field. */
export class UpdateOwnProfileDto {
    @IsOptional() @IsString() @MaxLength(30)
    fullName?: string;

    @IsOptional() @ValidateIf((_object, value) => value !== "") @IsString() @IsEmail() @MaxLength(255)
    email?: string;

    @IsOptional() @IsString() @MaxLength(20)
    phoneNum?: string;
}
