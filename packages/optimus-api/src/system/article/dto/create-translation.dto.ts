import { IsInt, IsString, IsUUID, Matches, MaxLength, Min } from "class-validator";

export class CreateTranslationDto {
    @IsUUID("4") readonly commandId: string;
    @IsInt() @Min(1) readonly sourceVersionId: number;
    @IsString() @MaxLength(16) @Matches(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/) readonly language: string;
}
