import { matches } from "@mosaic-base/permission";
import { core, CoreError } from "./core";

export interface RepositoryConnectionItem {
  id: string; name: string; provider: "gitea" | "github" | "gitlab"; baseUrl: string; enabled: boolean;
  namespaces: { id: string; path: string }[]; identityName: string;
  operatorIds?: string[]; lastCheckCode: string | null;
}
export interface GitHubAppFlowItem {
  id: string; name: string; organization: string; state: string; appId: string | null; appSlug: string | null;
  installationId: string | null; connectionId: string | null; webhookMode: "webhook" | "manual";
  webhookUrl: string; lastError: string | null; expiresAt: string; installUrl: string | null;
}
export interface GitHubAppStart extends GitHubAppFlowItem { creationUrl: string; manifest: Record<string, unknown> }
export interface RepositoryItem {
  id: string; connectionId: string; remoteId: string; path: string; description: string; visibility: string;
  connectionName?: string;
  defaultBranch: string | null; archived: boolean; sshUrl: string; lastCheckedAt: string;
}
export interface RepositoryDetail extends RepositoryItem {
  releaseEligible: boolean;
  grants: { id: string; targetId: string; state: string; verifiedAt: string | null; lastOperationCode: string | null }[];
  applications: { appId: string; name: string }[];
  sources: { id: string; name: string }[];
}
export interface RepositoryDiscovery { items: { id: string; path: string; visibility: string }[]; nextPage: number | null }
export interface CreateReceipt { id: string; repositoryId: string | null; state: string; failureCode: string | null }
export const repositoryPath = "system/deploy/repositories";
const id = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const readPath = new RegExp("^/(?:connections|" + id + "(?:/(?:branches|commits|manifest))?|connections/" + id + "/(?:discover|receipts/" + id + "))$");
const writeRoutes: Record<string, [RegExp, string[]][]> = {
  POST: [
    [/^\/github\/flows$/, ["name", "organization", "publicApiUrl", "webhookEnabled", "operatorIds"]],
    [/^\/connections$/, ["name", "provider", "baseUrl", "credentialToken", "namespaces", "operatorIds"]],
    [new RegExp("^/connections/" + id + "/create$"), ["namespaceId", "name", "description", "requestId"]],
    [new RegExp("^/connections/" + id + "/bind$"), ["remoteId"]],
    [new RegExp("^/(?:connections/" + id + "/probe|" + id + "/refresh)$"), []],
    [new RegExp("^/" + id + "/grants$"), ["targetId"]],
  ],
  PATCH: [
    [new RegExp("^/connections/" + id + "$"), ["enabled", "operatorIds", "credentialToken"]],
    [new RegExp("^/" + id + "$"), ["description"]],
  ],
  DELETE: [[new RegExp("^/" + id + "(?:/grants/" + id + ")?$"), []]],
};

export async function repositoryWorkspace(token: string, includeGitHubFlows = false) {
  const [connections, repositories, githubFlows] = await Promise.all([
    core<RepositoryConnectionItem[]>(repositoryPath + "/connections", token),
    core<RepositoryItem[]>(repositoryPath, token),
    includeGitHubFlows ? core<GitHubAppFlowItem[]>(repositoryPath + "/github/flows", token) : Promise.resolve([]),
  ]);
  return { connections, repositories, githubFlows };
}

export async function repositoryManagement(request: Request, route: string, user: { perms: string[]; type?: number }, token: string, origin: string) {
  const path = route.slice("deploy/repositories".length);
  const read = request.method === "GET";
  const allowed = read ? path === "" || path === "/github/flows" || readPath.test(path) : writeRoutes[request.method]?.find(([pattern]) => pattern.test(path));
  if (!allowed) throw new CoreError("notFound", 404);
  if (!user.perms.some(held => matches(held, read ? "platform:deploy:read" : "platform:deploy:write")))
    throw new CoreError("forbidden", 403);
  if (!read && request.headers.get("origin") !== origin) throw new CoreError("forbidden", 403);
  if ((path.startsWith("/github/") || !read && (path === "/connections" || request.method === "PATCH" && path.startsWith("/connections/"))) && user.type !== 0)
    throw new CoreError("forbidden", 403);

  let body: Record<string, unknown> | undefined;
  if (Array.isArray(allowed) && allowed[1].length) {
    if (!request.headers.get("content-type")?.includes("application/json")) throw new CoreError("validation", 400);
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 32768) throw new CoreError("validation", 400);
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed !== "object" || !parsed || Array.isArray(parsed)) throw new Error();
      body = Object.fromEntries(Object.entries(parsed).filter(([key]) => allowed[1].includes(key)));
      if (path === "/github/flows") body.adminOrigin = origin;
    } catch { throw new CoreError("validation", 400); }
  }
  const query = new URLSearchParams();
  if (read) {
    const input = new URL(request.url).searchParams;
    for (const key of path === "" ? ["forRelease"] : path.endsWith("/discover") ? ["namespaceId", "page"]
      : path.endsWith("/commits") ? ["branch", "page"]
        : path.endsWith("/branches") ? ["page"]
          : path.endsWith("/manifest") ? ["sha"] : []) {
      const value = input.get(key);
      if (value !== null) query.set(key, value);
    }
  }
  const result = await core(repositoryPath + path + (query.size ? "?" + query.toString() : ""), token, request.method, body, 30_000);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
