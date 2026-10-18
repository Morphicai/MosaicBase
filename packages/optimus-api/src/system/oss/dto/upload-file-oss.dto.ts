import { ApiProperty } from "@nestjs/swagger";
import { Type, Transform } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from "class-validator";
import { StoragePurpose } from "../storage.entity";

export class UploadUserInfoDto {
    id: string;
    account: string;
}

export class UploadExtraParamsDto {
    @IsUUID("4")
    uploadId: string;

    @IsIn(["media", "article-image", "site-brand", "client-media"])
    purpose: StoragePurpose;

    @ApiProperty({ description: "来源", required: true })
    @IsString()
    @Matches(/^[a-zA-Z0-9_-]{1,80}$/, { message: "business 必须为简单业务标识" })
    business: string;

    @ApiProperty({ enum: ["public", "private"], default: "private" })
    @IsOptional()
    @IsIn(["public", "private"])
    accessType?: "public" | "private";

    @ApiProperty({ description: "调整图片宽", required: false, default: 0 })
    @Type(() => Number)
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(4096)
    width?: number;

    @ApiProperty({ description: "调整图片高", required: false, default: 0 })
    @Type(() => Number)
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(4096)
    height?: number;

    @ApiProperty({ description: "图片压缩模式", required: false })
    mode?: string;

    @ApiProperty({ description: "图片质量百分比", required: false, default: 0 })
    @Type(() => Number)
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    quality?: number;

    @ApiProperty({ description: "是不需要缩略图", required: false, default: false })
    @Transform(({ value }) => value === "true" ? true : value === "false" ? false : value)
    @IsOptional()
    @IsBoolean()
    needThumbnail?: boolean;
}

export class UploadParamsDto {
    files: Express.Multer.File[];
    extra: UploadExtraParamsDto;
    user: UploadUserInfoDto;
}
