import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsNotEmpty } from "class-validator";

/**
 * 提升/降级超级管理员。
 *
 * 只有这一个字段，且**没有 `type` 字段**——这是刻意的。`type` 是权力字段，
 * 从来不该由请求体里的数值决定（见 `privilege-escalation.spec.ts` 记的那条
 * 免鉴权提权）。这里用一个布尔量表达意图，服务端自己翻译成 `type` 的值。
 */
export class UpdateSuperAdminDto {
    @ApiProperty({ description: "true=提升为超级管理员，false=降为普通账号" })
    @IsBoolean({ message: "isSuperAdmin 类型错误，正确类型 boolean" })
    @IsNotEmpty({ message: "isSuperAdmin 不能为空" })
    readonly isSuperAdmin: boolean;
}
