import { FileHashCheckDto } from "../../oss/dto/large-uploadfile.dto";
import { Type } from "class-transformer";
import { IsDefined, IsInt, Max, Min } from "class-validator";

export class WSUploadfileDto extends FileHashCheckDto {
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(1024)
    index: number;
    @IsDefined()
    sliceBlob: Buffer;
}

export class WSFileMergeDto extends FileHashCheckDto {}
