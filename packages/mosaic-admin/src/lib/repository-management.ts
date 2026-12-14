import { createHash } from "node:crypto";
import { matches } from "@mosaic-base/permission";
import { ADMIN_THEME_KEY, core, CoreError, LOCALE_COOKIE } from "./core";

export interface RepositoryConnectionItem {
  id: string; name: string; provider: "gitea" | "github" | "gitlab"; baseUrl: string; enabled: boolean;
  namespaces: { id: string; path: string }[]; identityName: string;
  operatorIds?: string[]; lastCheckCode: string | null;
}
export interface GitHubAppFlowItem {
  id: string; name: string; organization: string; state: string; appId: string | null; appSlug: string | null;
  installationId: string | null; connectionId: string | null; webhookMode: "webhook" | "manual";
  lastError: string | null; expiresAt: string; installUrl: string | null; managementUrl: string | null;
  checkedAt: string | null; configuredAt: string | null; canManage: boolean;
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
    [/^\/github\/flows$/, ["name", "organization", "webhookEnabled", "operatorIds"]],
    [new RegExp("^/github/flows/" + id + "/(?:creation|cancel)$"), []],
    [new RegExp("^/github/flows/" + id + "/verify-installation$"), ["installationId"]],
    [/^\/connections$/, ["name", "provider", "baseUrl", "credentialToken", "namespaces", "operatorIds"]],
    [new RegExp("^/connections/" + id + "/create$"), ["namespaceId", "name", "description", "requestId"]],
    [new RegExp("^/connections/" + id + "/bind$"), ["remoteId"]],
    [new RegExp("^/(?:connections/" + id + "/probe|" + id + "/refresh)$"), []],
    [new RegExp("^/" + id + "/grants$"), ["targetId"]],
  ],
  PATCH: [
    [new RegExp("^/connections/" + id + "$"), ["enabled", "operatorIds", "credentialToken", "namespaces"]],
    [new RegExp("^/" + id + "$"), ["description"]],
  ],
  DELETE: [[new RegExp("^/" + id + "(?:/grants/" + id + ")?$"), []], [new RegExp("^/github/flows/" + id + "$"), []]],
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

export async function repositoryOnboardingEnrollment(request: Request, route: string,
  user: { perms: string[]; type?: number }, token: string, origin: string): Promise<Response> {
  const match = /^deploy\/(onboarding\/enrollments|application-secret-enrollments|repository-credentials)\/([A-Za-z0-9_-]{43})$/.exec(route);
  const ticket = match?.[2];
  const application = match?.[1] === "application-secret-enrollments";
  const returnPath = application ? "/deployments" : "/repositories";
  if (!ticket || request.method !== "GET" && request.method !== "POST") throw new CoreError("notFound", 404);
  const permission = application ? "platform:deploy:write" : "platform:deploy:bootstrap";
  if ((!application && user.type !== 0) || !user.perms.some(held => matches(held, permission))) throw new CoreError("forbidden", 403);
  const submit = request.method === "POST";
  if (submit && request.headers.get("origin") !== origin) throw new CoreError("forbidden", 403);
  if (submit && request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded")
    throw new CoreError("validation", 400);
  const body = submit ? await request.text() : undefined;
  if (body && Buffer.byteLength(body) > 32768) throw new CoreError("validation", 400);
  const base = (process.env.MOSAIC_API_URL || "http://localhost:8084/api").replace(/\/$/, "");
  const cookies = request.headers.get("cookie")?.split(";").map(value => value.trim());
  const locale = cookies?.includes(`${LOCALE_COOKIE}=en-US`) ? "en-US" : "zh-CN";
  const theme = ["dark", "system"].find(value => cookies?.includes(`${ADMIN_THEME_KEY}=${value}`)) ?? "light";
  let response: Response;
  try {
    response = await fetch(base + "/system/" + route, {
      method: request.method, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + token, ...(submit
        ? { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" }
        : { "Accept-Language": locale, "X-Mosaic-Admin-Theme": theme }) },
      body,
    });
  } catch { throw new CoreError("unavailable"); }
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
  if (submit && response.status === 303 && response.headers.get("location") === origin + returnPath)
    return new Response(null, { status: 303, headers: { ...headers, Location: origin + returnPath } });
  // Native form submissions need the same-origin Origin header. Only the origin may appear as the referrer.
  // A used or expired link answers 410 with the same protected page that explains the next step.
  if (!submit && (response.ok || response.status === 410) && response.headers.get("content-type")?.startsWith("text/html")) {
    // Allow only the hash of the Core form stylesheet. Keep all other directives local.
    const style = response.headers.get("content-security-policy")
      ?.split(";").map(value => value.trim()).find(value => /^style-src 'sha256-[A-Za-z0-9+/]{43}='$/.test(value));
    const policy = `default-src 'none';${style ? ` ${style};` : ""} form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
    return new Response(response.body, { status: response.status, headers: { ...headers, "Referrer-Policy": response.ok ? "strict-origin" : "no-referrer",
      "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": policy } });
  }
  return new Response("Credential enrollment unavailable", { status: response.status >= 400 && response.status < 500 ? response.status : 502, headers });
}

const handoffScript = "document.getElementById('f').submit();";
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const unavailable = (status: number) => new Response("GitHub App handoff unavailable", { status: status >= 400 && status < 500 ? status : 502,
  headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } });
const expiredHandoff = (request: Request) => {
  const chinese = !request.headers.get("cookie")?.split(";").map(value => value.trim()).includes(`${LOCALE_COOKIE}=en-US`);
  const title = chinese ? "GitHub App 创建链接已过期" : "GitHub App creation link expired";
  const lead = chinese ? "请让你的助手调用 deploy_get_setup 刷新设置并获取新的链接。"
    : "Ask your assistant to call deploy_get_setup to refresh the setup and get a new link.";
  return new Response(`<!doctype html><html lang="${chinese ? "zh-CN" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body><main><h1>${title}</h1><p>${lead}</p></main></body></html>`, {
    status: 410, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" } });
};

/**
 * 托管的 GitHub App 创建页:把既有创建票据换成一张只提交到 github.com 的自动提交表单,
 * 让 Agent 只需给用户一个可打开的 GET 链接,不再自行构造 Manifest 表单。
 */
export async function repositoryOnboardingHandoff(request: Request, route: string,
  user: { perms: string[]; type?: number }, token: string): Promise<Response> {
  const match = /^deploy\/onboarding\/github-manifest\/([A-Za-z0-9_-]{40,64})$/.exec(route);
  if (!match || request.method !== "GET") throw new CoreError("notFound", 404);
  if (user.type !== 0 || !user.perms.some(held => matches(held, "platform:deploy:bootstrap"))) throw new CoreError("forbidden", 403);
  const base = (process.env.MOSAIC_API_URL || "http://localhost:8084/api").replace(/\/$/, "");
  let data: { creationUrl?: unknown; manifest?: unknown };
  try {
    const response = await fetch(base + "/system/deploy/repositories/github/manifest/" + match[1], {
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15000), headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
    if (!response.ok) {
      if (response.status === 410) {
        const failure = await response.json().catch(() => null) as { code?: unknown } | null;
        if (failure?.code === "SETUP_FLOW_EXPIRED") return expiredHandoff(request);
      }
      return unavailable(response.status);
    }
    const body = await response.json() as { code?: unknown; data?: typeof data };
    if (body.code !== 200 || !body.data) return unavailable(502);
    data = body.data;
  } catch { throw new CoreError("unavailable"); }
  const creationUrl = typeof data.creationUrl === "string" ? data.creationUrl : "";
  if (!/^https:\/\/github\.com\/organizations\/[A-Za-z0-9-]+\/settings\/apps\/new\?state=[A-Za-z0-9_-]{40,64}$/.test(creationUrl)
    || !data.manifest || typeof data.manifest !== "object") return unavailable(502);
  const cookies = request.headers.get("cookie")?.split(";").map(value => value.trim());
  const chinese = !cookies?.includes(`${LOCALE_COOKIE}=en-US`);
  const title = chinese ? "正在前往 GitHub 创建 App" : "Continuing to GitHub to create the App";
  const lead = chinese ? "即将在 GitHub 上为组织创建 Mosaic 使用的 GitHub App，创建后自动返回。" : "GitHub opens next to create the GitHub App for your organization, then returns here automatically.";
  const button = chinese ? "继续" : "Continue";
  const html = `<!doctype html><html lang="${chinese ? "zh-CN" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>${title}</title></head><body><main><h1>${title}</h1><p>${lead}</p>`
    + `<form id="f" method="POST" action="${escapeHtml(creationUrl)}"><input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(data.manifest))}">`
    + `<button type="submit">${button}</button></form><script>${handoffScript}</script></main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${createHash("sha256").update(handoffScript).digest("base64")}'; form-action https://github.com; base-uri 'none'; frame-ancestors 'none'` } });
}
