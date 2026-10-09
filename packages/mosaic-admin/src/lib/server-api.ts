import { matches } from "@optimus/permission";
import { core, currentAdmin, articleList, articleDetail, articleByGroup, articleCreate, articleUpdate, articlePublish, articleArchive, categoryTree, categoryCreate, categoryUpdate, categoryRemove, mediaList, mediaUpload, mediaRemove, siteGet, siteUpdate, createPreviewToken, CoreError, setupStatus, publicOrigin, readToken, sessionHeader, tokenAge, LOCALE_COOKIE } from "./core";
const json = (data: unknown, status = 200, cookie?: string) => Response.json(data, { status, headers: { "Cache-Control": "no-store", ...(cookie ? { "Set-Cookie": cookie } : {}) } });

const READ = "platform:content:read";
const WRITE = "platform:content:write";
const FILE_READ = "platform:file:read";
const FILE_WRITE = "platform:file:write";

export async function handleApi(request: Request, route: string): Promise<Response> {
  try {
    const method = request.method;

    // ── 无需认证的开路径 ─────────────────────────────────────────────
    if (route === "setup/status" && method === "GET") return json(await setupStatus());
    if (route === "captcha" && method === "GET") {
      const result = await core<{ id: string; img: string }>("captcha/img");
      if (typeof result.id !== "string" || !result.img?.startsWith("data:image/svg+xml;base64,")) throw new CoreError("unavailable");
      return json({ id: result.id, img: result.img });
    }
    if (route === "session" && method === "DELETE") return json({ ok: true }, 200, sessionHeader("", 0));
    if (route === "setup" && method === "POST") {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request);
      const payload = pickStrings(body, ["account", "password", "fullName", "email", "siteName", "siteDescription"]);
      if (!payload.account || !payload.password) throw new CoreError("validation", 400);
      if ((await setupStatus()).isInitialized) throw new CoreError("alreadyInstalled", 409);
      await core("setup/initialize", undefined, "POST", payload);
      return json({ ok: true });
    }
    if (route === "session" && method === "POST") {
      // 登录：发放 HttpOnly 会话 Cookie，不要求已有 token
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request);
      const payload = pickStrings(body, ["account", "password", "captchaId", "verifyCode"]);
      if (!payload.account || !payload.password || !payload.captchaId || !payload.verifyCode) throw new CoreError("validation", 400);
      const result = await core<{ accessToken: string }>("login", undefined, "POST", payload);
      if (typeof result.accessToken !== "string") throw new CoreError("unavailable");
      const token = result.accessToken.replace(/^Bearer\s+/i, "");
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new CoreError("unavailable");
      await currentAdmin(token);
      const age = tokenAge(token);
      if (age <= 0) throw new CoreError("unauthenticated", 401);
      return json({ ok: true }, 200, sessionHeader(token, age));
    }

    // ── 需要认证的读路径 ─────────────────────────────────────────────
    const token = readToken(request.headers);
    const user = await currentAdmin(token);

    if (route === "me" && method === "GET") return json(user);
    if (route === "articles" && method === "GET") {
      requirePerm(user, READ);
      return json(await articleList(token!, new URL(request.url).searchParams));
    }
    const artMatch = /^articles\/([\w-]+)(\/(publish|archive))?$/.exec(route);
    if (artMatch && method === "GET" && !artMatch[3]) {
      requirePerm(user, READ);
      return json(await articleDetail(token!, artMatch[1]));
    }
    if (route === "articles/by-group" && method === "GET") {
      requirePerm(user, READ);
      const group = new URL(request.url).searchParams.get("group") || "";
      return json(await articleByGroup(token!, group));
    }
    if (route === "categories" && method === "GET") {
      requirePerm(user, READ);
      const name = new URL(request.url).searchParams.get("name") || undefined;
      return json(await categoryTree(token!, name));
    }
    if (route === "media" && method === "GET") {
      requirePerm(user, FILE_READ);
      return json(await mediaList(token!, new URL(request.url).searchParams));
    }
    if (route === "site" && method === "GET") {
      requirePerm(user, "platform:document:read");
      return json(await siteGet(token!));
    }

    // ── 需要认证的写路径 ─────────────────────────────────────────────
    if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);

    // 媒体上传（multipart，单独路径处理，不走 JSON body 分支）
    if (route === "media/upload" && method === "POST") {
      requirePerm(user, FILE_WRITE);
      const form = await request.formData();
      // Core 的 upload DTO 要求 business 为字符串业务标识；BFF 统一补齐默认值
      if (!form.get("business")) form.set("business", "admin-media");
      return json(await mediaUpload(token!, form));
    }
    // 媒体删除（无 body，引用校验由 Core 处理）
    const mediaMatch = /^media\/(\d+)$/.exec(route);
    if (mediaMatch && method === "DELETE") {
      requirePerm(user, FILE_WRITE);
      await mediaRemove(token!, mediaMatch[1]);
      return json({ ok: true });
    }

    // 需要 JSON body 的动作：POST（非发布/归档/上传）、PUT。publish/archive/DELETE 可空 body
    const needsJson = method === "PUT" || (method === "POST" && !/publish|archive/.test(route));
    const body = (method === "DELETE" || !needsJson) ? {} : (assertJson(request), await readBody(request));

    if (route === "site" && method === "PUT") {
      requirePerm(user, "platform:document:write");
      return json(await siteUpdate(token!, body as unknown as import("./contracts").SiteConfig));
    }

    if (route === "preferences" && method === "POST") {
      if (!["zh-CN", "en-US"].includes(String(body.locale))) throw new CoreError("validation", 400);
      return json({ ok: true }, 200, LOCALE_COOKIE + "=" + body.locale + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000" + (publicOrigin().startsWith("https:") ? "; Secure" : ""));
    }

    if (route === "articles" && method === "POST") {
      requirePerm(user, WRITE);
      const input = parseArticleInput(body) as import("./contracts").ArticleInput;
      return json(await articleCreate(token!, input));
    }
    if (artMatch && !artMatch[3] && method === "PUT") {
      requirePerm(user, WRITE);
      const input = parseArticleInput(body, true);
      return json(await articleUpdate(token!, artMatch[1], input));
    }
    if (route === "preview-token" && method === "POST") {
      requirePerm(user, READ);
      const articleId = typeof body.articleId === "string" || typeof body.articleId === "number" ? String(body.articleId) : "";
      if (!articleId) throw new CoreError("validation", 400);
      return json({ token: createPreviewToken(articleId) });
    }
    if (artMatch && artMatch[3] === "publish" && method === "POST") {
      requirePerm(user, WRITE);
      return json(await articlePublish(token!, artMatch[1]));
    }
    if (artMatch && artMatch[3] === "archive" && method === "POST") {
      requirePerm(user, WRITE);
      return json(await articleArchive(token!, artMatch[1]));
    }
    if (route === "categories" && method === "POST") {
      requirePerm(user, WRITE);
      const input = parseCategoryInput(body) as import("./contracts").CategoryInput;
      return json(await categoryCreate(token!, input));
    }

    const catMatch = /^categories\/(\d+)$/.exec(route);
    if (catMatch && method === "PUT") {
      requirePerm(user, WRITE);
      const input = parseCategoryInput(body, true);
      return json(await categoryUpdate(token!, Number(catMatch[1]), input));
    }
    if (catMatch && method === "DELETE") {
      requirePerm(user, WRITE);
      await categoryRemove(token!, Number(catMatch[1]));
      return json({ ok: true });
    }

    throw new CoreError("notFound", 404);
  } catch (error) {
    const failure = error instanceof CoreError ? error : new CoreError("unavailable");
    let cookie: string | undefined;
    if (failure.kind === "unauthenticated") { try { cookie = sessionHeader("", 0); } catch {} }
    const bodyOut: Record<string, unknown> = { error: failure.kind };
    const backendCode = (error as any)?.code;
    if (backendCode !== undefined) bodyOut.backendCode = backendCode;
    const msg = (error as any)?.message;
    if (typeof msg === "string" && msg !== failure.kind) bodyOut.message = msg;
    return json(bodyOut, failure.status, cookie);
  }
}

function requirePerm(user: { perms: string[] }, code: string) {
  if (!user.perms.includes("*") && !user.perms.some(p => matches(p, code))) throw new CoreError("forbidden", 403);
}

function assertJson(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new CoreError("validation", 400);
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length > 16384) throw new CoreError("validation", 400);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { throw new CoreError("validation", 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CoreError("validation", 400);
  return body as Record<string, unknown>;
}

function pickStrings(body: Record<string, unknown>, keys: string[]) {
  const out: Record<string, string> = {};
  for (const k of keys) { if (typeof body[k] === "string" && (body[k] as string).trim()) out[k] = (body[k] as string).trim(); }
  return out;
}

function parseCategoryInput(body: Record<string, unknown>, partial = false): Partial<import("./contracts").CategoryInput> {
  const input: Record<string, unknown> = {};
  if (typeof body.name === "string") input.name = body.name.trim();
  if (typeof body.code === "string") input.code = body.code.trim().toLowerCase();
  if (typeof body.description === "string") input.description = body.description.trim();
  if (typeof body.sortWeight === "number" && Number.isFinite(body.sortWeight)) input.sortWeight = Math.max(0, Math.min(999, Math.floor(body.sortWeight)));
  if (body.parentId === null) input.parentId = null;
  else if (typeof body.parentId === "number" && Number.isFinite(body.parentId) && body.parentId > 0) input.parentId = Math.floor(body.parentId);
  if (body.config && typeof body.config === "object") {
    const cfg = body.config as Record<string, unknown>;
    const outCfg: Record<string, number> = {};
    if (typeof cfg.maxCoverImages === "number") outCfg.maxCoverImages = Math.max(1, Math.min(10, Math.floor(cfg.maxCoverImages)));
    if (typeof cfg.maxVersions === "number") outCfg.maxVersions = Math.max(1, Math.min(50, Math.floor(cfg.maxVersions)));
    if (Object.keys(outCfg).length) input.config = outCfg;
  }
  if (!partial) {
    if (typeof input.name !== "string" || !input.name) throw new CoreError("validation", 400);
    if (typeof input.code !== "string" || !input.code) throw new CoreError("validation", 400);
  }
  return input as Partial<import("./contracts").CategoryInput>;
}


function parseArticleInput(body: Record<string, unknown>, partial = false): Partial<import("./contracts").ArticleInput> {
  const input: Record<string, unknown> = {};
  if (typeof body.title === "string") { const v = body.title.trim(); if (v || !partial) input.title = v; }
  if (typeof body.content === "string") { const v = body.content; if (v || !partial) input.content = v; }
  for (const k of ["summary", "slug", "seoTitle", "seoDescription", "seoKeywords", "translationGroup"] as const) {
    if (typeof body[k] === "string") input[k] = (body[k] as string).trim();
  }
  if (typeof body.categoryId === "number" && Number.isFinite(body.categoryId) && body.categoryId > 0) input.categoryId = Math.floor(body.categoryId);
  if (typeof body.language === "string" && ["zh-CN", "en-US"].includes(body.language)) input.language = body.language;
  if (Array.isArray(body.coverImages)) input.coverImages = body.coverImages.filter((x: unknown) => typeof x === "string") as string[];
  if (typeof body.sortWeight === "number" && Number.isFinite(body.sortWeight)) input.sortWeight = Math.max(0, Math.min(999, Math.floor(body.sortWeight)));
  if (body.scheduledAt === null) input.scheduledAt = null;
  else if (typeof body.scheduledAt === "string" && body.scheduledAt.trim()) input.scheduledAt = body.scheduledAt.trim();
  if (!partial) {
    if (typeof input.title !== "string" || !input.title) throw new CoreError("validation", 400);
    if (typeof input.content !== "string" || !input.content) throw new CoreError("validation", 400);
    if (typeof input.categoryId !== "number" || !input.categoryId) throw new CoreError("validation", 400);
  }
  return input as Partial<import("./contracts").ArticleInput>;
}
