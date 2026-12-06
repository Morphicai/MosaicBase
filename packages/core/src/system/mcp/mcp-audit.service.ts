import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

/**
 * MCP 审计服务（字段白名单 + 脱敏 + 失败降级）。
 *
 * 记录字段白名单：sub/client_id/grant_id/tool/modelKey/recordKey/status/failureCode/duration/requestId。
 * 不记录完整 values/result（敏感/大体积）。
 * 写入失败：告警降级（不阻塞写操作，但记录失败）。
 */
@Injectable()
export class McpAuditService {
    constructor(private readonly config: ConfigService) {}

    /** 记录审计日志（字段白名单 + 脱敏）。 */
    async log(params: {
        tool: string;
        status: "success" | "failure";
        failureCode?: string;
        duration: number;
        sub?: string;
        clientId?: string;
        grantId?: string;
        modelKey?: string;
        recordKey?: string;
        requestId?: string;
    }): Promise<void> {
        try {
            // 字段白名单（脱敏：不记录完整 values/result）
            const logEntry = {
                sub: params.sub,
                client_id: params.clientId,
                grant_id: params.grantId,
                tool: params.tool,
                model_key: params.modelKey,
                record_key: params.recordKey,
                status: params.status,
                failure_code: params.failureCode,
                duration: params.duration,
                request_id: params.requestId,
                timestamp: new Date().toISOString(),
            };

            // 写入审计日志（复用 operation-log 体系）
            // 当前为占位实现，实际由 OperationLogService 写入
            console.log("[MCP AUDIT]", JSON.stringify(logEntry));
        } catch (error) {
            // 告警降级：不阻塞写操作，但记录失败
            console.error("[MCP AUDIT] Failed to write audit log:", error);
        }
    }
}
