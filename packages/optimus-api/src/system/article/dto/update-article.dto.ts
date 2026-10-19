import { OmitType, PartialType } from "@nestjs/swagger";
import { IsInt, IsUUID, Min } from "class-validator";
import { CreateArticleDto } from "./create-article.dto";

export class UpdateArticleDto extends PartialType(OmitType(CreateArticleDto, ["commandId"] as const)) {
    @IsUUID("4") commandId: string;
    @IsInt() @Min(1) expectedRevision: number;
}
