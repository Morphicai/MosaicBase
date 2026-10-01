import { NextFunction, Request, Response } from "express";
import { Logger } from "./log4j.util";
import { sanitizeLogUrl, sanitizeLogValue } from "./log-sanitize";

export function logger(req: Request, res: Response, next: NextFunction) {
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

    next();

    if (statusCode >= 500) {
        Logger.error(logFormat);
    } else if (statusCode >= 400) {
        Logger.warn(logFormat);
    } else {
        Logger.access(logFormat);
        Logger.log(logFormat);
    }
}
