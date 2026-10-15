import { Type } from "class-transformer";
import { IsInt, IsString, Matches, Max, MaxLength, Min } from "class-validator";

export class FileHashCheckDto {
    @IsString()
    @MaxLength(255)
    name: string;

    @Matches(/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/)
    hash: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(1024 * 1024 * 1024)
    size: number;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(1024)
    total: number;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(10 * 1024 * 1024)
    chunkSize: number;
}
