import { IsDateString, ValidateIf } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

import { ContentMutationDto } from "./content-command.dto";

export class UpdateScheduleDto extends ContentMutationDto {
    @ApiProperty({
        description: "预定发布时间，设置为null表示取消预定发布",
        example: "2025-11-04T10:00:00Z",
        required: true,
    })
    @IsDateString()
    @ValidateIf((_, value) => value !== null)
    readonly scheduledAt!: string | null;
}
