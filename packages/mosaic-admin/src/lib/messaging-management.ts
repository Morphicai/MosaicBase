import { matches } from "@mosaic-base/permission";
import { core, CoreError } from "./core";
import type { MessagingSection } from "./messaging-navigation";

export type MessageField = { key: string; label: string; type: "text" | "secret" | "boolean" | "integer" | "select";
  required?: boolean; min?: number; max?: number; choices?: string[] };
export type MessageDriver = { key: string; label: string; channel: "email" | "sms"; templateMode: "rendered" | "approved"; fields: MessageField[]; signedReceipt: boolean; statusQuery: boolean };
export type MessageConnection = { id: string; name: string; driverKey: string; environment: string; enabled: boolean; revision: number;
  settingsRevision: number; checkState: "verified" | "configuration-valid" | "failed" | null; checkedAt: string | null; credentialsConfigured: boolean;
  receiptsConfigured: boolean; receiptUrl: string | null;
  purposes: string[]; settings: Record<string, string | number | boolean> };
type MessageScene = { sceneKey: string; name: string; channel: "email" | "sms"; enabled: boolean;
  activeBinding: { connectionId: string } | null };
type MessageTemplate = { id: string; templateKey: string; revision: number };
export type MessageRecord = {
  messageId: string; origin: string; sourceId: string; sceneKey: string | null; createdAtMs: number; state: string;
  mode: "direct" | "scene"; channel: "email" | "sms" | null;
  connectionId: string; connectionRevision: string; templateRevision: string | null; locale: string | null; maskedRecipient: string;
  providerMessageId: string | null; acceptedAtMs: number | null;
  events?: { id: string; state: string; code: string | null; occurredAtMs: number }[];
};
export type MessageDirectRoute = { environment: string; channel: "email" | "sms"; connectionId: string | null; revision: number };

export async function messagingWorkspace(token: string, section: MessagingSection) {
  const [scenes, connections, drivers, templates, directRoutes] = await Promise.all([
    section === "send" ? [] : core<MessageScene[]>("system/messaging/scenes", token),
    core<MessageConnection[]>("system/messaging/connections", token),
    core<MessageDriver[]>("system/messaging/drivers", token),
    section === "records" ? core<MessageTemplate[]>("system/messaging/templates", token) : [],
    section === "send" ? core<MessageDirectRoute[]>("system/messaging/direct/routes", token) : [],
  ]);
  return {
    scenes: scenes.map(({ sceneKey, name, channel, enabled, activeBinding }) =>
      ({ sceneKey, name, channel, enabled, connectionId: activeBinding?.connectionId })),
    templates: templates.map(({ id, templateKey, revision }) => ({ id, templateKey, revision })),
    connections, drivers, directRoutes,
  };
}

const uuid = "[a-f0-9-]{36}";
const routes = [
  ["GET", "(connections|drivers)", "read"],
  ["POST", "connections", "connection"], ["PATCH", `connections/${uuid}`, "connection"],
  ["POST", `connections/${uuid}/check`, "connection"], ["POST", `connections/${uuid}/credentials`, "credential"],
  ["POST", `connections/${uuid}/receipt`, "credential"],
  ["PATCH", "direct/routes/(email|sms)", "connection"], ["POST", "direct/test/(email|sms)", "test"],
  ["GET", `records(?:/${uuid})?`, "records"],
  ["POST", `records/${uuid}/refresh`, "records"],
] as const;

export async function messagingManagement(request: Request, route: string, user: { perms: string[] }, token: string, origin: string) {
  const target = route.slice("messaging/".length);
  const permission = routes.find(([method, pattern]) =>
    method === request.method && new RegExp(`^${pattern}$`).test(target))?.[2];
  if (!permission) throw new CoreError("notFound", 404);
  if (!user.perms.some(held => matches(held, `platform:messaging:${permission}`))) throw new CoreError("forbidden", 403);
  let body: unknown;
  if (request.method !== "GET") {
    if (request.headers.get("origin") !== origin) throw new CoreError("forbidden", 403);
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > 285000 || (raw && !request.headers.get("content-type")?.includes("application/json")))
      throw new CoreError("validation", 400);
    try { body = raw ? JSON.parse(raw) : {}; } catch { throw new CoreError("validation", 400); }
  }
  try {
    const query = target === "records" ? new URL(request.url).search : "";
    return Response.json({ data: await core(`system/messaging/${target}${query}`, token, request.method, body) });
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    const reason = error.failureCode ?? (/^[A-Z][A-Z0-9_]{2,100}$/.test(error.message) ? error.message : error.kind);
    return Response.json({ error: reason }, { status: error.status });
  }
}
