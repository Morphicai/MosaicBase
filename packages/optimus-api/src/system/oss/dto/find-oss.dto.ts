import { ApiProperty } from "@nestjs/swagger";

import { ReqListQuery } from "../../../shared/utils/req-list-query";

export class FindOssDto extends ReqListQuery {
    @ApiProperty({ description: "搜索条件，起始时间", required: false })
    startDay?: string;

    @ApiProperty({ description: "搜索条件，结束时间", required: false })
    endDay?: string;

    @ApiProperty({ description: "文件名关键字（匹配原始文件名与存储键名）", required: false })
    keyword?: string;

    @ApiProperty({ description: "可见性筛选", enum: ["public", "private"], required: false })
    accessType?: string;

    @ApiProperty({ description: "每页条数（与 size 等价，size 优先）", required: false })
    pageSize?: number;
}
