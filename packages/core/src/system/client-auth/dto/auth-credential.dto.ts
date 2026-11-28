import { IsObject } from "class-validator";

/** API 只接受键值均为字符串的 Secret payload；避免存入无界嵌套对象或可执行配置。 */
export class WriteAuthCredentialDto {
    @IsObject()
    payload: Record<string, unknown>;
}
