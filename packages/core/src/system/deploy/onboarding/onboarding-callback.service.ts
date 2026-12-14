import { OAuthService } from "../../oauth/oauth.service";
import { HttpException, Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import type { Response } from "express";
import { retryAfterSeconds } from "@mosaic-base/repository-provider";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { safeRequestId, safeSetupAudit, setupFlowMetadata } from "./onboarding-audit";
import { OnboardingError } from "./onboarding-flow.service";
import { OnboardingCallbackTicketEntity, OnboardingFlowEntity } from "./onboarding.entity";
import { OnboardingRateLimitService, setupEndpointKey } from "./onboarding-rate-limit.service";

export interface CallbackRequest { requestId: string; source: string; }
export interface CallbackWork {
    observe(ticket: OnboardingCallbackTicketEntity | undefined, flow: OnboardingFlowEntity): Promise<void>;
    admit(manager?: EntityManager): Promise<void>;
}
export const unmeteredCallback: CallbackWork = { observe: async () => undefined, admit: async () => undefined };

@Injectable()
export class OnboardingCallbackService {
    private readonly logger = new Logger(OnboardingCallbackService.name);

    constructor(private readonly limits: OnboardingRateLimitService, private readonly logs: OperationLogService,
        @InjectRepository(OnboardingFlowEntity) private readonly flows: Repository<OnboardingFlowEntity>, private readonly oauth: OAuthService) {}

    async run<T>(request: CallbackRequest, action: string, execute: (context: CallbackWork) => Promise<T>, actorId?: string): Promise<T> {
        let flow: OnboardingFlowEntity | undefined;
        let originRequestId: string | undefined;
        let grantId: string | undefined;
        let failureCode: string | undefined;
        const context: CallbackWork = {
            observe: async (ticket, current) => {
                flow = current;
                originRequestId = safeRequestId(ticket?.result?.originRequestId);
                grantId = safeRequestId(ticket?.result?.grantId);
                if (ticket) await this.limits.consume("ingress", { ticket: ticket.tokenHash });
                if (grantId && !await this.oauth.isSetupCallbackGrantCurrent(grantId, current.createdBy, current.clientId))
                    throw new OnboardingError("SETUP_ACCESS_DENIED");
            },
            admit: async manager => {
                if (!flow) return;
                await this.limits.consume("callback", { actor: flow.createdBy, client: flow.clientId, flow: flow.id,
                    instance: setupEndpointKey(flow.providerKind ?? flow.driverKey!, String(flow.options.baseUrl)) }, manager);
            },
        };
        const started = Date.now();
        try {
            await this.limits.consume("ingress", { source: request.source });
            return await execute(context);
        } catch (error) {
            failureCode = safeCallbackFailure(error);
            throw error;
        } finally {
            try {
                const current = flow && await this.flows.findOne(flow.id);
                await this.logs.createLog({ module: "deployment-onboarding", action,
                    description: "Deployment onboarding callback", userId: actorId ?? flow?.createdBy,
                    status: failureCode ? "failed" : "success", errorMessage: failureCode, duration: Date.now() - started,
                    afterData: { request_id: safeRequestId(request.requestId), client_id: flow?.clientId, grant_id: grantId,
                        ...safeSetupAudit({ ...(flow ? setupFlowMetadata(flow) : {}), action, toState: current?.state,
                            revision: current?.revision ?? flow?.revision, originRequestId }) } }, { redactFailure: true });
            } catch {
                this.logger.warn("Deployment onboarding callback audit unavailable");
            }
        }
    }
}

const callbackCodes = new Set([
    "SETUP_ACCESS_DENIED", "SETUP_CALLBACK_INVALID", "SETUP_CALLBACK_ORIGIN_INVALID", "SETUP_CSRF_INVALID",
    "SETUP_FLOW_EXPIRED", "SETUP_INPUT_INVALID", "SETUP_STATE_CONFLICT", "SETUP_COMMAND_REUSED", "SETUP_COMMAND_IN_PROGRESS",
    "SETUP_OUTCOME_UNCONFIRMED", "SETUP_IDENTITY_MISMATCH", "SETUP_SCOPE_INVALID", "SETUP_RATE_LIMITED",
    "GITHUB_APP_STATE_INVALID", "GITHUB_APP_FLOW_EXPIRED", "GITHUB_APP_FLOW_UNCONFIRMED", "GITHUB_APP_FLOW_IN_PROGRESS",
    "GITHUB_APP_CALLBACK_REUSED", "GITHUB_APP_INSTALLATION_INVALID", "GITHUB_APP_INSTALLATION_CHANGED",
    "GITHUB_APP_INSTALLATION_SCOPE_MISMATCH", "GITHUB_APP_PERMISSIONS_INSUFFICIENT", "GITHUB_APP_CREDENTIAL_SAVE_FAILED",
    "GITHUB_APP_FLOW_NOT_FOUND", "GITHUB_APP_FLOW_STATE_INVALID", "GITHUB_APP_CONNECTION_CONFLICT", "AUTHENTICATION_FAILED", "INSTALLATION_SUSPENDED",
    "GITHUB_WEBHOOK_INVALID", "GITHUB_WEBHOOK_SIGNATURE_INVALID",
    "INVALID_INPUT", "FORBIDDEN", "NOT_ACCESSIBLE", "CONFLICT", "REMOTE_REJECTED",
]);
function safeCallbackFailure(error: unknown): string {
    const code = error instanceof OnboardingError ? (error.code === "RATE_LIMITED" ? "SETUP_RATE_LIMITED" : error.code) : error instanceof HttpException ? error.message : "";
    return callbackCodes.has(code) ? code : "MCP_INTERNAL_ERROR";
}

export async function callbackResponse<T>(response: Response, result: Promise<T>): Promise<T> {
    try { return await result; }
    catch (error) {
        if (error instanceof OnboardingError && ["SETUP_RATE_LIMITED", "RATE_LIMITED"].includes(error.code)) {
            const retryAfter = retryAfterSeconds(error.options.retryAfter) ?? 60;
            response.setHeader("Retry-After", String(retryAfter));
            throw new HttpException({ code: "SETUP_RATE_LIMITED", message: "SETUP_RATE_LIMITED", retryable: true, retryAfter }, 429);
        }
        if (error instanceof OnboardingError) {
            const code = safeCallbackFailure(error);
            const status = code === "SETUP_CALLBACK_INVALID" || code === "SETUP_INPUT_INVALID" ? 400
                : code === "SETUP_ACCESS_DENIED" ? 403 : code === "SETUP_FLOW_EXPIRED" ? 410
                : code === "MCP_INTERNAL_ERROR" ? 500 : 409;
            throw new HttpException({ code, message: code, retryable: false }, status);
        }
        const code = safeCallbackFailure(error);
        const status = error instanceof HttpException && code !== "MCP_INTERNAL_ERROR" ? error.getStatus() : 500;
        throw new HttpException({ code, message: code, retryable: false }, status);
    }
}
