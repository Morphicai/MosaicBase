import { safeRequestId, safeSetupAudit, SetupAuditMetadata } from "../deploy/onboarding/onboarding-audit";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { OperationLogService } from "../../shared/services/operation-log.service";

/**
 * MCP 审计服务（字段白名单 + 脱敏 + 失败降级）。
 *
 * 记录字段白名单：sub/client_id/grant_id/tool/modelKey/recordKey/status/failureCode/duration/requestId。
 * 不记录完整 values/result（敏感/大体积）。
 * 写入失败：告警降级（不阻塞写操作，但记录失败）。
 */
@Injectable()
export class McpAuditService {
    constructor(
        private readonly config: ConfigService,
        private readonly operationLog: OperationLogService,
    ) {}

    /** 记录审计日志（字段白名单 + 脱敏）。 */
    async log(params: {
        tool: string;
        status: "success" | "failed";
        failureCode?: string;
        duration: number;
        sub?: string;
        clientId?: string;
        grantId?: string;
        modelKey?: string;
        recordKey?: string;
        requestId?: string;
        repositoryId?: string;
        targetId?: string;
        appId?: string;
        envName?: string;
        deploymentId?: string;
        commandId?: string;
        setup?: SetupAuditMetadata;
        auth?: { providerKind?: string; sourceKey?: string; realmKey?: string; methodKey?: string; connectionKey?: string; action?: string };
        service?: { serviceKey?: string; origin?: string; requestId?: string; version?: number; action?: string };
    }): Promise<void> {
        try {
            // 字段白名单（脱敏：不记录完整 values/result）
            const logEntry = {
                module: "mcp",
                action: params.tool,
                description: `MCP ${params.tool} ${params.status}`,
                userId: params.sub,
                beforeData: undefined,
                afterData: {
                    client_id: params.clientId,
                    grant_id: params.grantId,
                    model_key: params.modelKey,
                    record_key: params.recordKey,
                    request_id: safeRequestId(params.requestId),
                    repository_id: params.repositoryId,
                    target_id: params.targetId,
                    app_id: params.appId,
                    env_name: params.envName,
                    deployment_id: params.deploymentId,
                    command_id: params.commandId,
                    ...(params.setup ? safeSetupAudit(params.setup) : {}),
                    ...(params.auth ? { provider_kind: params.auth.providerKind, source_key: params.auth.sourceKey,
                        realm_key: params.auth.realmKey, method_key: params.auth.methodKey, connection_key: params.auth.connectionKey,
                        auth_action: params.auth.action } : {}),
                    ...(params.service ? { service_key: params.service.serviceKey, portal_origin: params.service.origin,
                        portal_request_id: params.service.requestId, portal_version: params.service.version,
                        service_action: params.service.action } : {}),
                },
                status: params.status,
                errorMessage: params.failureCode,
                duration: params.duration,
                method: "POST",
                path: "/mcp",
            };

            // 写入审计日志（复用 operation-log 体系）
            if (params.setup || params.auth || params.service) await this.operationLog.createLog(logEntry, { redactFailure: true });
            else await this.operationLog.createLog(logEntry);
        } catch {
            // 告警降级：不阻塞写操作，但记录失败
            console.error("[MCP AUDIT] Failed to write audit log");
        }
    }
}
