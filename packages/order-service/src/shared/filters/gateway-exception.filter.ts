import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from "@nestjs/common";
import type { HttpException } from "@nestjs/common";
import { CategoryReferencesConflict, ProductFieldValidationError } from "../../business/commerce/commerce-category-error";
import { CommerceBuyerError } from "../../business/commerce/commerce-buyer-error";

/** 业务服务统一错误外形；5xx 不把堆栈/数据库/上游地址返回给调用方。 */
@Catch()
export class GatewayExceptionFilter implements ExceptionFilter {
    catch(exception: unknown, host: ArgumentsHost): void {
        const response = host.switchToHttp().getResponse<any>();
        const request = host.switchToHttp().getRequest<any>();
        // The shared guard can resolve Nest from a different pnpm peer dependency instance.
        const httpError = exception instanceof Error ? exception as Partial<HttpException> : undefined;
        const errorStatus = typeof httpError?.getStatus === "function" ? httpError.getStatus() : undefined;
        const status = typeof errorStatus === "number" && Number.isInteger(errorStatus) && errorStatus >= 400 && errorStatus <= 599
            ? errorStatus : HttpStatus.INTERNAL_SERVER_ERROR;
        const requestId = String(request.headers?.["x-mosaic-request-id"] || request.headers?.["x-request-id"] || "");
        const raw = status < 500 && typeof httpError?.getResponse === "function" ? httpError.getResponse() : null;
        const message = status >= 500 ? "业务服务暂时不可用" : safeMessage(raw, exception);
        if (requestId) response.setHeader("X-Request-Id", requestId);
        const reason = exception instanceof CommerceBuyerError ? exception.reason : undefined;
        const references = exception instanceof CategoryReferencesConflict
            ? { categoryKey: exception.categoryKey, productCodes: exception.productCodes } : undefined;
        const field = exception instanceof ProductFieldValidationError
            ? { field: exception.field, locale: exception.locale } : undefined;
        if (!response.headersSent) response.status(status).json({ code: status, msg: message, data: { requestId, reason, ...references, ...field } });
    }
}

function safeMessage(raw: unknown, exception: unknown): string {
    if (typeof raw === "string") return raw;
    if (raw && typeof raw === "object" && typeof (raw as any).message === "string") return (raw as any).message;
    return exception instanceof Error ? exception.message : "请求失败";
}
