import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import { ResultData } from "../../../shared/utils/result";

/** Stable, non-secret control/file errors, including 503 and durable operation identity. */
@Catch(HttpException)
export class StorageHttpExceptionFilter implements ExceptionFilter {
    catch(error: HttpException, host: ArgumentsHost) {
        const status = error.getStatus(), body: any = error.getResponse();
        const message = typeof body === "string" ? body : body?.message;
        const code = typeof message === "string" && /^[A-Z][A-Z0-9_]{2,100}$/.test(message) ? message : status === 400 ? "STORAGE_VALIDATION_FAILED" : status === 403 ? "STORAGE_FORBIDDEN" : status === 409 ? "STORAGE_CONFLICT" : "STORAGE_OPERATION_FAILED";
        const operationId = typeof body?.operationId === "string" && /^[a-f0-9-]{36}$/.test(body.operationId) ? body.operationId : undefined;
        host.switchToHttp().getResponse().status(status).set("Cache-Control", "no-store").json(ResultData.fail(status, code, { code, ...(operationId ? { operationId } : {}) }));
    }
}
