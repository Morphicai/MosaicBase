import { IsInt, IsUUID, Min } from "class-validator";

export class ContentMutationDto {
    @IsUUID("4") commandId: string;
    @IsInt() @Min(1) expectedRevision: number;
}
export class PublishContentDto extends ContentMutationDto {
    @IsInt() @Min(1) versionId: number;
}
