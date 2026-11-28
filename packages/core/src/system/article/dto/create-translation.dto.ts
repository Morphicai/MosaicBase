import { IsInt, IsString, IsUUID, Min } from "class-validator";

export class CreateTranslationDto {
    @IsUUID("4") readonly commandId: string;
    @IsInt() @Min(1) readonly sourceVersionId: number;
    @IsString() readonly language: string;
}
