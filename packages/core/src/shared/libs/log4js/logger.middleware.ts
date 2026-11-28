import { NextFunction, Request, Response } from "express";
import { Logger } from "./log4j.util";
import { sanitizeLogUrl, sanitizeLogValue } from "./log-sanitize";

export function logger(req: Request, res: Response, next: NextFunction) {
    // 响应完成后再取状态码:请求进入时 res.statusCode 仍是默认 200,
    // 提前捕获会把 POST 默认的 201 等真实应答状态记成 200。
    res.on("finish", () => {
        const statusCode = res.statusCode;
        const logFormat = `-----------------------------------------------------------------------
    RequestOriginal: ${sanitizeLogUrl(req.originalUrl)}
    Method: ${req.method}
    IP: ${req.ip}
    StatusCode: ${statusCode}
    Params: ${JSON.stringify(sanitizeLogValue(req.params))}
    Query: ${JSON.stringify(sanitizeLogValue(req.query))}
    Body: [redacted]
    -----------------------------------------------------------------------`;

        if (statusCode >= 500) {
            Logger.error(logFormat);
        } else if (statusCode >= 400) {
            Logger.warn(logFormat);
        } else {
            Logger.access(logFormat);
            Logger.log(logFormat);
        }
    });

    next();
}
