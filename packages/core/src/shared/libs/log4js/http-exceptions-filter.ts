import { Catch, HttpException, ExceptionFilter, ArgumentsHost } from "@nestjs/common";
import { Logger } from "./log4j.util";
import { sanitizeLogUrl } from "./log-sanitize";
import { apiMessage, apiRequestId, type ReadApiLanguages } from "./api-message";

@Catch(HttpException)
export class HttpExceptionsFilter implements ExceptionFilter {
    constructor(private readonly readApiLanguages?: ReadApiLanguages) {}

    async catch(exception: any, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse();
        const request = ctx.getRequest();
        const status = exception.getStatus();
        const requestId = apiRequestId(request);
        const exceptionResponse = exception.getResponse();
        const logFormat = `-----------------------------------------------------------------------
        Request original url: ${sanitizeLogUrl(request.originalUrl)}
        Method: ${request.method}
        IP: ${request.ip}
        Status code: ${status}
        Response: ${exception.toString() + `（${exceptionResponse?.message || exception.message}）`}
        -----------------------------------------------------------------------
        `;
        Logger.info(logFormat);

        // Extract meaningful message from exception response
        let msg = exception.message;
        if (exceptionResponse) {
            if (typeof exceptionResponse === "string") {
                msg = exceptionResponse;
            } else if (exceptionResponse.message) {
                msg = exceptionResponse.message;
            } else if (exceptionResponse.error) {
                msg = exceptionResponse.error;
            }
        }

        // 结构化业务码透传(如 ssoRequired,SDK 按字符串 code 解析):异常负载带 code 时保留,
        // 否则回落 HTTP 状态码——此前恒取 status 会把规范承诺的稳定业务码抹掉,
        // 且与无过滤器的测试环境行为不一致。
        const businessCode = typeof (exceptionResponse as any)?.code === "string" ? (exceptionResponse as any).code : status;
        const localized = await apiMessage(businessCode, request, this.readApiLanguages, exceptionResponse?.messageParameters);
        response.setHeader("X-Request-ID", requestId);
        if (localized) response.setHeader("Cache-Control", "private, no-store");
        // 结构化载荷透传:message/error/code 之外的字段(failureCode、
        // grants/volumes/errors/conflicts 等清单)进 data,供 BFF 失败码归一
        // 与前端确认框渲染;此前只留 code/msg 会把清单吞掉。
        const structured = typeof exceptionResponse === "object" && exceptionResponse !== null
            ? Object.fromEntries(Object.entries(exceptionResponse as Record<string, unknown>)
                .filter(([key]) => !["message", "error", "code", "messageParameters"].includes(key)))
            : {};
        response.status(status).json({
            code: businessCode,
            error: localized?.text ?? (exceptionResponse?.message || exception.message),
            msg: localized?.text ?? msg,
            ...(localized && { messageLocale: localized.locale }),
            data: { ...structured, requestId },
        });
    }
}
