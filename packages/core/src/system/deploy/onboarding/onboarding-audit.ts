import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import type { OnboardingFlowEntity } from "./onboarding.entity";

export interface SetupInvocation {
    requestId: string;
    grantId?: string;
    metadata: SetupAuditMetadata;
}

export interface SetupAuditMetadata {
    flowId?: unknown;
    resourceType?: unknown;
    providerKind?: unknown;
    driverKey?: unknown;
    strategy?: unknown;
    instanceId?: unknown;
    connectionId?: unknown;
    repositoryId?: unknown;
    namespaceId?: unknown;
    action?: unknown;
    fromState?: unknown;
    toState?: unknown;
    catalogRevision?: unknown;
    flowVersion?: unknown;
    revision?: unknown;
    originRequestId?: unknown;
}

export const setupStates = ["STARTED", "WAITING_EXTERNAL_AUTHORIZATION", "CREDENTIAL_STORED", "IDENTITY_VERIFIED",
    "SCOPE_CONFIGURED", "READY", "EXPIRED", "REVOKED", "DISABLED", "FAILED"] as const;
const actions = ["external-authorization", "credential-stored", "begin-installation", "installation-verified",
    "verify", "configure", "complete", "finalize", "probe", "enable", "bind", "github-create", "github-install",
    "github-webhook", "credential-enrollment", "credential-form"] as const;
export const setupUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const requestIdPattern = /^[A-Za-z0-9._:-]{1,128}$/;

export function safeRequestId(value: unknown): string | undefined {
    return typeof value === "string" && requestIdPattern.test(value) ? value : undefined;
}

export function onboardingRequest(req: Request, res: Response) {
    const request = req as Request & { mosaicRequestId?: string };
    const requestId = safeRequestId(request.mosaicRequestId) ?? safeRequestId(req.headers["x-request-id"]) ?? randomUUID();
    request.mosaicRequestId = requestId;
    res.setHeader("x-request-id", requestId);
    // Use the verified socket peer. Forwarded addresses cannot mint new buckets.
    return { requestId, source: req.socket?.remoteAddress?.replace(/^::ffff:/, "").toLowerCase() ?? "unknown" };
}

export function setupFlowMetadata(flow: OnboardingFlowEntity): SetupAuditMetadata {
    return { flowId: flow.id, resourceType: flow.resourceType, providerKind: flow.providerKind, driverKey: flow.driverKey,
        strategy: flow.strategy, instanceId: flow.instanceId, connectionId: flow.connectionId,
        fromState: flow.state, revision: flow.revision, catalogRevision: flow.catalogRevision, flowVersion: flow.flowVersion };
}

export function safeSetupAudit(meta: SetupAuditMetadata): Record<string, string | number> {
    const output: Record<string, string | number> = {};
    const id = (key: string, value: unknown, pattern = setupUuid) => {
        if (typeof value === "string" && pattern.test(value)) output[key] = value;
    };
    const member = (key: string, value: unknown, values: readonly string[]) => {
        if (typeof value === "string" && values.includes(value)) output[key] = value;
    };
    id("flow_id", meta.flowId);
    id("instance_id", meta.instanceId);
    id("connection_id", meta.connectionId);
    id("namespace_id", meta.namespaceId, /^[0-9A-Za-z_.:-]{1,64}$/);
    id("catalog_revision", meta.catalogRevision, /^[0-9a-f]{64}$/);
    id("origin_request_id", meta.originRequestId, requestIdPattern);
    member("resource_type", meta.resourceType, ["repository", "target"]);
    member("provider_kind", meta.providerKind, ["github", "gitea", "gitlab"]);
    member("driver_key", meta.driverKey, ["coolify-api"]);
    member("strategy", meta.strategy, ["access-token", "github-app-manifest"]);
    member("action", meta.action, actions);
    member("from_state", meta.fromState, setupStates);
    member("to_state", meta.toState, [...setupStates, "created", "rejected", "unconfirmed"]);
    for (const [key, value] of [["flow_version", meta.flowVersion], ["revision", meta.revision]] as const)
        if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) output[key] = value;
    return output;
}
