import { createParamDecorator, ExecutionContext } from "@nestjs/common";

/** `ServiceGrantGuard` 校验通过后写入 request 的调用方身份，与 `ServiceTrustLevel` 同源 */
export interface ServiceContext {
    key: string;
    name: string;
    trustLevel: string;
    grants: string[];
}

/**
 * 取出 `ServiceGrantGuard` 验证过的调用方服务身份。
 *
 * 只能在挂了 `@RequireGrant(...)` 且类上 `@UseGuards(ServiceGrantGuard)` 的接口里用——
 * 没经过该 Guard，`request.service` 不存在，取到的是 `undefined`。
 * 这不是客户端能伪造的字段：`key` 来自 service token 校验后查服务目录得到的结果，
 * 不是请求体/请求头里任何调用方能直接写的值。
 */
export const CurrentService = createParamDecorator((_data: unknown, ctx: ExecutionContext): ServiceContext => {
    const request = ctx.switchToHttp().getRequest();
    return request.service;
});
