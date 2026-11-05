import { embedApi } from "./embed";
import { serviceManagement } from "./service-management";
import { authManagement } from "./auth-management";
import { storageManagement } from "./storage-management";
import { secretsManagement } from "./secrets-management";
import { deployManagement } from "./deploy-management";
import { sitePreviewImpact, adminSessionStatus } from "./core";
import { matches } from "@mosaic-base/permission";
import { core, currentAdmin, publicFile, mediaContent, articleCreateTranslation, articleList, articleDetail, articleByGroup, articleCreate, articleUpdate, articlePublish, articleArchive, categoryTree, categoryCreate, categoryUpdate, categoryRemove, mediaList, mediaUpload, mediaRemove, siteGet, siteUpdate, createPreviewToken, CoreError, setupStatus, publicOrigin, readToken, sessionHeader, tokenAge, LOCALE_COOKIE, adminUserList, adminUserCreate, adminUserUpdate, adminUserSetStatus, adminUserResetPassword, adminUserRemove, roleList, rolePerms, roleGrantableCatalog, roleCreate, roleUpdate, roleUpdatePerms, roleRemove, clientUserList, clientUserDetail, clientUserSetStatus, i18nNamespaces, i18nListEntries, i18nGetEntry, i18nPreviewImport, i18nCreateEntry, i18nUpdateEntry, i18nDeleteEntry, i18nListMissing, i18nWriteTranslation, i18nExport, i18nImport, I18N_READ, I18N_WRITE } from "./core";
const json = (data: unknown, status = 200, cookie?: string) => Response.json(data, { status, headers: { "Cache-Control": "no-store", ...(cookie ? { "Set-Cookie": cookie } : {}) } });

const READ = "platform:content:read";
const WRITE = "platform:content:write";
const FILE_READ = "platform:file:read";
const FILE_WRITE = "platform:file:write";

export async function handleApi(request: Request, route: string): Promise<Response> {
  try {
    const method = request.method;
    if (route === "health" && method === "GET") return json({ status: "ok" });
    // Entry pages need a local interface preference before installation/login.
    if (route === "preferences" && method === "POST") {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request);
      if (!["zh-CN", "en-US"].includes(String(body.locale))) throw new CoreError("validation", 400);
      return json({ ok: true }, 200, LOCALE_COOKIE + "=" + body.locale + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000" + (publicOrigin().startsWith("https:") ? "; Secure" : ""));
    }

    // ── 无需认证的开路径 ─────────────────────────────────────────────
    if (route === "setup/status" && method === "GET") return json(await setupStatus());
    // 管理端邀请的受邀人公开入口(token 即凭据;字符集校验后转发,防注入与枚举语义在 Core)。
    const inviteMatch = /^invitations\/([A-Za-z0-9_-]{43})(\/(begin-verify|confirm-verify|activate-local))?$/.exec(route);
    if (inviteMatch) {
      const [, inviteToken, , inviteAction] = inviteMatch;
      if (method === "GET" && !inviteAction) return json(await core(`auth/invitations/${inviteToken}`));
      if (method !== "POST" || !inviteAction) throw new CoreError("notFound", 404);
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request, 4096);
      if (inviteAction === "begin-verify") onlyFields(body, []);
      if (inviteAction === "confirm-verify") onlyFields(body, ["code"]);
      if (inviteAction === "activate-local") onlyFields(body, ["password"]);
      return json(await core(`auth/invitations/${inviteToken}/${inviteAction}`, undefined, "POST", body));
    }
    if (route === "login/challenge" && method === "POST") {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request);
      if (typeof body.account !== "string" || !body.account.trim() || body.account.length > 255) throw new CoreError("validation", 400);
      return json(await core("login/challenge", undefined, "POST", { account: body.account.trim() }));
    }
    // 媒体库的公开图片/缩略图：<img> 不带会话，必须在鉴权前放行；公开与否由 Core 判定
    const fileMatch = /^proxy\/file\/(.+)$/.exec(route);
    if (fileMatch && method === "GET") return await publicFile(fileMatch[1]);
    if ((route === "session" && method === "DELETE") || (route === "session/logout-all" && method === "POST")) {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      if (route === "session/logout-all") { assertJson(request); onlyFields(await readBody(request), []); }
      const token = readToken(request.headers);
      const cookie = sessionHeader("", 0);
      if (!token) return json({ ok: true, revocation: "not-requested" }, 200, cookie);
      try {
        const value = await core<{ revoked: boolean }>(route === "session" ? "auth/admin/logout" : "auth/admin/logout-all", token, "POST");
        if (value?.revoked !== true) throw new CoreError("unavailable");
        return json({ ok: true, revocation: "confirmed" }, 200, cookie);
      } catch (error) {
        if (error instanceof CoreError && error.kind === "unauthenticated") return route === "session"
          ? json({ ok: true, revocation: "inactive" }, 200, cookie)
          : json({ error: "unauthenticated" }, 401, cookie);
        return json({ error: "revocationUnconfirmed", localSignedOut: true }, 503, cookie);
      }
    }
    if (route === "setup" && method === "POST") {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request);
      const payload = pickStrings(body, ["account", "password", "fullName", "email", "siteName", "siteDescription"]);
      if (typeof body.password === "string" && body.password.trim()) payload.password = body.password;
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
      const payload = pickStrings(body, ["account", "password", "altcha"]);
      if (typeof body.password === "string" && body.password.trim()) payload.password = body.password;
      if (!payload.account || !payload.password || payload.account.length > 255 || (payload.altcha?.length || 0) > 8192) throw new CoreError("validation", 400);
      const result = await core<{ accessToken: string }>("login", undefined, "POST", payload);
      if (typeof result.accessToken !== "string") throw new CoreError("unavailable");
      const token = result.accessToken.replace(/^Bearer\s+/i, "");
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new CoreError("unavailable");
      const session = await adminSessionStatus(token);
      if (session.purpose === "normal") await currentAdmin(token);
      const age = tokenAge(token);
      if (age <= 0) throw new CoreError("unauthenticated", 401);
      return json({ ok: true, state: session.purpose === "password-change" ? "recovery" : "ready" }, 200, sessionHeader(token, age));
    }

    // Dedicated self-service routes precede the normal workspace identity boundary.
    if (route === "session" && method === "GET") return json(await adminSessionStatus(readToken(request.headers)));
    if (["session/recovery", "session/refresh"].includes(route) && method === "POST") {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request, 4096), token = readToken(request.headers);
      if (!token) throw new CoreError("unauthenticated", 401);
      onlyFields(body, route === "session/recovery" ? ["newPassword"] : []);
      if (route === "session/recovery" && (typeof body.newPassword !== "string" || body.newPassword.length < 8 || new TextEncoder().encode(body.newPassword).length > 72)) throw new CoreError("validation", 400);
      const value = await core<{ accessToken?: string; passwordChanged?: boolean; requiresLogin?: boolean }>(
        route === "session/recovery" ? "auth/admin/recovery" : "update/token", token, "POST", body);
      if (value.passwordChanged === true && value.requiresLogin === true) return json({ passwordChanged: true, requiresLogin: true }, 200, sessionHeader("", 0));
      if (typeof value.accessToken !== "string") throw new CoreError("unavailable");
      const next = value.accessToken.replace(/^Bearer\s+/i, "");
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(next)) throw new CoreError("unavailable");
      await currentAdmin(next);
      return json({ ok: true, ...(value.passwordChanged ? { passwordChanged: true } : {}) }, 200, sessionHeader(next, tokenAge(next)));
    }

    // ── 管理域 SSO(登录页公开入口;事务与票据都在 Core,这里只做受控代理) ──
    if (route === "auth/admin/sso/begin" && method === "POST") {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request, 4096);
      onlyFields(body, ["realmKey", "connectionKey"]);
      const realmKey = typeof body.realmKey === "string" ? body.realmKey : "";
      const connectionKey = typeof body.connectionKey === "string" ? body.connectionKey : "";
      // 转发路径由受控字符集拼接,杜绝注入;begin 限流在 Core(按对端地址,admin-app 声明触发)。
      // P2 统一链:管理端 begin 收敛为统一端点 + applicationKey=admin-app 声明,旧平行端点已删除。
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(realmKey) || !/^[A-Za-z0-9_-]{1,100}$/.test(connectionKey)) throw new CoreError("validation", 400);
      const value = await core<{ mode?: string; authorizationUrl?: string }>(`auth/realms/${realmKey}/begin`, undefined, "POST", { connectionKey, applicationKey: "admin-app" });
      if (value?.mode !== "redirect" || typeof value.authorizationUrl !== "string" || !/^https?:\/\//i.test(value.authorizationUrl)) throw new CoreError("unavailable");
      // 只透传跳转地址;事务 id、过期时间等细节不出 BFF。
      return json({ authorizationUrl: value.authorizationUrl });
    }
    if (route === "sso/link/complete" && method === "POST") {
      if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);
      assertJson(request);
      const body = await readBody(request, 4096);
      onlyFields(body, ["link"]);
      const token = readToken(request.headers);
      if (!token) throw new CoreError("unauthenticated", 401);
      // 绑定要求密码登录的正常会话:改密临时会话在 Core 侧被拒绝(不承认临时凭据绑定身份)。
      if (typeof body.link !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.link)) throw new CoreError("validation", 400);
      const value = await core<{ linked?: boolean }>("auth/admin/sso/link/complete", token, "POST", { link: body.link });
      if (value?.linked !== true) throw new CoreError("unavailable");
      return json({ ok: true, linked: true });
    }

    // ── 需要认证的读路径 ─────────────────────────────────────────────
    const token = readToken(request.headers);
    let user: Awaited<ReturnType<typeof currentAdmin>>;
    try { user = await currentAdmin(token); }
    catch (error) {
      if (error instanceof CoreError && error.kind === "unauthenticated" && token) {
        const session = await adminSessionStatus(token);
        if (session.purpose === "password-change") throw new CoreError("recoveryRequired", 403);
      }
      throw error;
    }
    if (route.startsWith("embed/")) return await embedApi(request, route, user, token!);
    if (route === "workbench/summary" && method === "GET") return json(await core("system/workbench/summary", token));
    if (route === "services" || route.startsWith("services/") || route.startsWith("service-applications/") || route.startsWith("federation/") || route === "events") return await serviceManagement(request, route, user, token!, publicOrigin());
    if (route.startsWith("auth/")) return await authManagement(request, route, user, token!, publicOrigin());
    if (route === "storage" || route.startsWith("storage/")) return await storageManagement(request, route, user, token!, publicOrigin());
    if (route === "secrets" || route.startsWith("secrets/")) return await secretsManagement(request, route, user, token!, publicOrigin());
    if (route === "deploy" || route.startsWith("deploy/")) return await deployManagement(request, route, user, token!, publicOrigin());

    if (route === "me" && method === "GET") return json(user);
    if (route === "articles" && method === "GET") {
      requirePerm(user, READ);
      return json(await articleList(token!, new URL(request.url).searchParams));
    }
    const artMatch = /^articles\/([1-9][0-9]*)(\/(publish|archive))?$/.exec(route);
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
    const mediaContentMatch = /^media\/(\d+)\/content$/.exec(route);
    if (mediaContentMatch && method === "GET") {
      requirePerm(user, FILE_READ);
      return await mediaContent(token!, mediaContentMatch[1], new URL(request.url).searchParams.get("variant") || "original");
    }
    if (route === "media" && method === "GET") {
      requirePerm(user, FILE_READ);
      return json(await mediaList(token!, new URL(request.url).searchParams));
    }
    if (route === "site" && method === "GET") {
      requirePerm(user, "platform:document:read");
      return json(await siteGet(token!));
    }

    // ── T08：运营账号 / 角色 / C 端用户 / 认证来源（读）──────────────
    if (route === "users" && method === "GET") {
      requirePerm(user, "platform:user:read");
      const params = new URL(request.url).searchParams;
      return json(await adminUserList(token!, {
        page: Number(params.get("page")) || 1,
        size: Number(params.get("size")) || 15,
        account: params.get("account") || undefined,
        fullName: params.get("fullName") || undefined,
        status: params.get("status") !== null && params.get("status") !== "" ? (Number(params.get("status")) as 0 | 1) : undefined,
        roleId: params.get("roleId") || undefined,
      }));
    }
    if (route === "roles" && method === "GET") {
      requirePerm(user, "platform:role:read");
      const params = new URL(request.url).searchParams;
      return json(await roleList(token!, { page: Number(params.get("page")) || 1, size: Number(params.get("size")) || 50, name: params.get("name") || undefined }));
    }
    if (route === "roles/grantable-catalog" && method === "GET") {
      requirePerm(user, "platform:permission:write");
      return json(await roleGrantableCatalog(token!));
    }
    const rolePermsMatch = /^roles\/(\d+)\/perms$/.exec(route);
    if (rolePermsMatch && method === "GET") {
      requirePerm(user, "platform:role:read");
      return json(await rolePerms(token!, Number(rolePermsMatch[1])));
    }
    if (route === "client-users" && method === "GET") {
      requirePerm(user, "platform:client-user:read");
      const params = new URL(request.url).searchParams;
      return json(await clientUserList(token!, {
        page: Number(params.get("page")) || 1,
        size: Number(params.get("size")) || 15,
        keyword: params.get("keyword") || undefined,
        status: params.get("status") || undefined,
      }));
    }
    const clientUserMatch = /^client-users\/([\w-]+)$/.exec(route);
    if (clientUserMatch && method === "GET") {
      requirePerm(user, "platform:client-user:read");
      return json(await clientUserDetail(token!, clientUserMatch[1]));
    }
    const i18nEntryMatch = /^i18n\/entries\/([1-9][0-9]{0,19})$/.exec(route);
    if (i18nEntryMatch && method === "GET") {
      requirePerm(user, I18N_READ);
      return json(await i18nGetEntry(token!, i18nEntryMatch[1]));
    }
    // ── i18n（读） ──────────────────────────────────────────────────
    if (route === "i18n/namespaces" && method === "GET") {
      requirePerm(user, I18N_READ);
      return json(await i18nNamespaces(token!));
    }
    if (route === "i18n/entries" && method === "GET") {
      requirePerm(user, I18N_READ);
      const params = new URL(request.url).searchParams;
      return json(await i18nListEntries(token!, {
        namespace: params.get("namespace") || "",
        page: Number(params.get("page")) || 1,
        pageSize: Number(params.get("pageSize")) || 50,
        keyword: params.get("keyword") || undefined,
      }));
    }
    if (route === "i18n/missing" && method === "GET") {
      requirePerm(user, I18N_READ);
      const params = new URL(request.url).searchParams;
      const namespace = params.get("namespace") || "";
      const locale = params.get("locale") || "";
      if (!namespace || !locale) throw new CoreError("validation", 400);
      return json(await i18nListMissing(token!, namespace, locale));
    }
    if (route === "i18n/export" && method === "GET") {
      requirePerm(user, I18N_READ);
      const params = new URL(request.url).searchParams;
      const namespace = params.get("namespace") || "";
      if (!namespace) throw new CoreError("validation", 400);
      return json(await i18nExport(token!, namespace));
    }

    if (method === "GET" || method === "HEAD") throw new CoreError("notFound", 404);
    // ── 需要认证的写路径 ─────────────────────────────────────────────
    if (request.headers.get("origin") !== publicOrigin()) return json({ error: "forbidden" }, 403);

    // 媒体上传（multipart，单独路径处理，不走 JSON body 分支）
    if (route === "media/upload" && method === "POST") {
      requirePerm(user, FILE_WRITE);
      const form = await request.formData();
      // Core 的 upload DTO 要求 business 为字符串业务标识；BFF 统一补齐默认值
      if (!form.get("business")) form.set("business", "admin-media");
      if (!form.get("accessType")) form.set("accessType", "private");
      if (!["public", "private"].includes(String(form.get("accessType")))) throw new CoreError("validation", 400);
      if (!["media", "article-image", "site-brand"].includes(String(form.get("purpose")))) throw new CoreError("validation", 400);
      for (const key of [...form.keys()]) if (!["file", "business", "accessType", "purpose", "uploadId", "needThumbnail", "width", "height", "quality"].includes(key)) form.delete(key);
      return json(await mediaUpload(token!, form));
    }
    // 媒体删除（无 body，引用校验由 Core 处理）
    const mediaMatch = /^media\/(\d+)$/.exec(route);
    if (mediaMatch && method === "DELETE") {
      requirePerm(user, FILE_WRITE);
      return json(await mediaRemove(token!, mediaMatch[1]));
    }

    // Content lifecycle commands now carry the same explicit preconditions as saves.
    const needsJson = method === "PUT" || method === "POST" || (method === "DELETE" && !!i18nEntryMatch);
    const body = !needsJson ? {} : (assertJson(request), await readBody(request, ["i18n/import", "i18n/import/preview"].includes(route) ? 1024 * 1024 + 8192 : 262144));

    if (route === "me" && method === "PUT") {
      const fields = ["fullName", "email", "phoneNum"];
      if (!Object.keys(body).length || Object.keys(body).some(key => !fields.includes(key) || typeof body[key] !== "string")) throw new CoreError("validation", 400);
      await core("user/me", token!, "PUT", Object.fromEntries(Object.entries(body).map(([key, value]) => [key, (value as string).trim()])));
      return json(await currentAdmin(token!));
    }
    if (route === "me/password" && method === "POST") {
      if (Object.keys(body).some(key => !["currentPassword", "newPassword"].includes(key)) || typeof body.currentPassword !== "string" || typeof body.newPassword !== "string" || !body.currentPassword || body.newPassword.length < 8 || new TextEncoder().encode(body.newPassword).length > 72 || !body.newPassword.trim()) throw new CoreError("validation", 400);
      try { await core("changePassword", token!, "POST", { password: body.currentPassword, newPassword: body.newPassword }); }
      catch (error) { if (error instanceof CoreError && error.kind === "invalidLogin") return json({ error: "wrongPassword" }, 400); throw error; }
      return json({ ok: true }, 200, sessionHeader("", 0));
    }

    if (route === "site" && method === "PUT") {
      requirePerm(user, "platform:document:write");
      return json(await siteUpdate(token!, body));
    }
    if (route === "site/language-impact/preview" && method === "POST") {
      requirePerm(user, "platform:document:write");
      return json(await sitePreviewImpact(token!, body));
    }

    if (route === "articles" && method === "POST") {
      requirePerm(user, WRITE);
      const input = { ...parseArticleInput(body), ...contentCommand(body, false) } as import("./contracts").ArticleInput & { commandId: string };
      return json(await articleCreate(token!, input));
    }
    const translationMatch = /^articles\/(\d+)\/translations$/.exec(route);
    if (translationMatch && method === "POST") {
      requirePerm(user, READ); requirePerm(user, WRITE);
      const language = typeof body.language === "string" ? body.language.trim() : "";
      if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language)) throw new CoreError("validation", 400);
      return json(await articleCreateTranslation(token!, translationMatch[1], language, contentCommand(body, false).commandId, positiveVersion(body.sourceVersionId)));
    }
    if (artMatch && !artMatch[3] && method === "PUT") {
      requirePerm(user, WRITE);
      const input = { ...parseArticleInput(body, true), ...contentCommand(body) };
      return json(await articleUpdate(token!, artMatch[1], input));
    }
    if (route === "preview-link" && method === "POST") {
      requirePerm(user, READ);
      const articleId = typeof body.articleId === "string" || typeof body.articleId === "number" ? String(body.articleId) : "";
      if (!/^[1-9][0-9]*$/.test(articleId)) throw new CoreError("validation", 400);
      if (!Number.isSafeInteger(body.versionId) || Number(body.versionId) < 1) throw new CoreError("validation", 400);
      const article = await articleDetail(token!, articleId);
      // Only a version belonging to this article may be signed; it need not still be current.
      await core(`article/${articleId}/version/${body.versionId}`, token!);
      const base = new URL(process.env.MOSAIC_PORTAL_PUBLIC_URL || "http://localhost:8086");
      if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw new CoreError("unavailable");
      const url = new URL(`/${article.language}/preview/${encodeURIComponent(articleId)}`, base);
      url.searchParams.set("token", createPreviewToken(articleId, body.versionId as number, article.language));
      return json({ url: url.toString() });
    }
    if (artMatch && artMatch[3] === "publish" && method === "POST") {
      requirePerm(user, WRITE);
      return json(await articlePublish(token!, artMatch[1], { ...contentCommand(body), versionId: positiveVersion(body.versionId) }));
    }
    if (artMatch && artMatch[3] === "archive" && method === "POST") {
      requirePerm(user, WRITE);
      return json(await articleArchive(token!, artMatch[1], contentCommand(body)));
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

    // ── T08 写路径 ───────────────────────────────────────────────────
    if (route === "users" && method === "POST") {
      requirePerm(user, "platform:user:write");
      const input = parseAdminUserCreate(body);
      return json(await adminUserCreate(token!, input));
    }
    const userMatch = /^users\/([\w-]+)$/.exec(route);
    if (userMatch && method === "PUT") {
      requirePerm(user, "platform:user:write");
      const input = parseAdminUserUpdate(body);
      return json(await adminUserUpdate(token!, userMatch[1], input));
    }
    if (userMatch && method === "DELETE") {
      requirePerm(user, "platform:user:write");
      // 禁停自己
      if (String(user.id) === userMatch[1]) throw new CoreError("forbidden", 403);
      await adminUserRemove(token!, userMatch[1]);
      return json({ ok: true });
    }
    const userStatusMatch = /^users\/([\w-]+)\/status$/.exec(route);
    if (userStatusMatch && method === "PUT") {
      requirePerm(user, "platform:user:write");
      if (String(user.id) === userStatusMatch[1]) throw new CoreError("forbidden", 403); // 不能停自己
      const status = Number(body.status) as 0 | 1;
      if (status !== 0 && status !== 1) throw new CoreError("validation", 400);
      return json(await adminUserSetStatus(token!, userStatusMatch[1], status));
    }
    const userResetMatch = /^users\/([\w-]+)\/reset-password$/.exec(route);
    if (userResetMatch && method === "POST") {
      requirePerm(user, "platform:user:write");
      if (String(user.id) === userResetMatch[1]) throw new CoreError("forbidden", 403);
      return json(await adminUserResetPassword(token!, userResetMatch[1]));
    }

    if (route === "roles" && method === "POST") {
      requirePerm(user, "platform:role:write");
      if (typeof body.name !== "string" || !body.name.trim()) throw new CoreError("validation", 400);
      return json(await roleCreate(token!, { name: body.name.trim(), remark: typeof body.remark === "string" ? body.remark.trim() : undefined }));
    }
    const roleMatch = /^roles\/(\d+)$/.exec(route);
    if (roleMatch && method === "PUT") {
      requirePerm(user, "platform:role:write");
      const input: import("./contracts").RoleUpdateInput = {};
      if (typeof body.name === "string" && body.name.trim()) input.name = body.name.trim();
      if (typeof body.remark === "string") input.remark = body.remark.trim();
      return json(await roleUpdate(token!, Number(roleMatch[1]), input));
    }
    if (roleMatch && method === "DELETE") {
      requirePerm(user, "platform:role:write");
      await roleRemove(token!, Number(roleMatch[1]));
      return json({ ok: true });
    }
    const rolePermsWriteMatch = /^roles\/(\d+)\/perms$/.exec(route);
    if (rolePermsWriteMatch && method === "PUT") {
      requirePerm(user, "platform:permission:write");
      if (!Array.isArray(body.menuCodes) || body.menuCodes.some(code => typeof code !== "string" || !code.trim())) throw new CoreError("validation", 400);
      const codes = [...new Set(body.menuCodes as string[])];
      return json(await roleUpdatePerms(token!, Number(rolePermsWriteMatch[1]), codes));
    }

    if (clientUserMatch && method === "PUT") {
      requirePerm(user, "platform:client-user:write");
      const status = String(body.status || "");
      if (!["active", "banned"].includes(status)) throw new CoreError("validation", 400);
      return json(await clientUserSetStatus(token!, clientUserMatch[1], status as "active" | "banned"));
    }

    // ── i18n（写） ──────────────────────────────────────────────────
    const I18N_NS_RE = /^[a-z][a-z0-9-]{0,63}$/;
    const I18N_KEY_RE = /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/;
    const I18N_LOCALE_RE = /^[a-z]{2}(-[A-Z]{2})?$/;
    const isTranslations = (v: unknown): v is Record<string, string> =>
      !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v as Record<string, unknown>).every(x => typeof x === "string");

    if (route === "i18n/entries" && method === "POST") {
      requirePerm(user, I18N_WRITE); onlyFields(body, ["namespace", "key", "translations", "remark"]);
      const namespace = typeof body.namespace === "string" ? body.namespace : "";
      const key = typeof body.key === "string" ? body.key : "";
      if (!I18N_NS_RE.test(namespace) || !I18N_KEY_RE.test(key)) throw new CoreError("validation", 400);
      if (!isTranslations(body.translations)) throw new CoreError("validation", 400);
      const dto: { namespace: string; key: string; translations: Record<string, string>; remark?: string } = { namespace, key, translations: body.translations };
      if (typeof body.remark === "string") dto.remark = body.remark;
      return json(await i18nCreateEntry(token!, dto));
    }
    if (i18nEntryMatch && method === "PUT") {
      requirePerm(user, I18N_WRITE); onlyFields(body, ["expectedRevision", "translations", "remark"]);
      const dto: { expectedRevision: number; translations?: Record<string, string>; remark?: string } = { expectedRevision: requiredRevision(body.expectedRevision) };
      if (body.translations !== undefined) {
        if (!isTranslations(body.translations)) throw new CoreError("validation", 400);
        dto.translations = body.translations;
      }
      if (typeof body.remark === "string") dto.remark = body.remark;
      if (!Object.keys(dto).length) throw new CoreError("validation", 400);
      return json(await i18nUpdateEntry(token!, i18nEntryMatch[1], dto));
    }
    if (i18nEntryMatch && method === "DELETE") {
      requirePerm(user, I18N_WRITE); onlyFields(body, ["expectedRevision"]);
      await i18nDeleteEntry(token!, i18nEntryMatch[1], requiredRevision(body.expectedRevision));
      return json({ ok: true });
    }
    if (route === "i18n/translation" && method === "PUT") {
      requirePerm(user, I18N_WRITE); onlyFields(body, ["entryId", "namespace", "key", "locale", "text", "expectedRevision"]);
      const entryId = typeof body.entryId === "string" ? body.entryId : "";
      if (!/^[1-9][0-9]{0,19}$/.test(entryId)) throw new CoreError("validation", 400);
      const namespace = typeof body.namespace === "string" ? body.namespace : "";
      const key = typeof body.key === "string" ? body.key : "";
      const locale = typeof body.locale === "string" ? body.locale : "";
      const text = typeof body.text === "string" ? body.text : "";
      if (!I18N_NS_RE.test(namespace) || !I18N_KEY_RE.test(key) || !I18N_LOCALE_RE.test(locale)) throw new CoreError("validation", 400);
      if (!text) throw new CoreError("validation", 400);
      return json(await i18nWriteTranslation(token!, { entryId, namespace, key, locale, text, expectedRevision: requiredRevision(body.expectedRevision) }));
    }
    if (["i18n/import", "i18n/import/preview"].includes(route) && method === "POST") {
      requirePerm(user, I18N_WRITE);
      const preview = route.endsWith("/preview");
      onlyFields(body, ["namespace", "entries", "mode", ...(preview ? [] : ["expectedNamespaceRevision", "previewDigest", "previewToken"])]);
      const namespace = typeof body.namespace === "string" ? body.namespace : "";
      if (!I18N_NS_RE.test(namespace) || (body.mode !== "merge" && body.mode !== "replace")) throw new CoreError("validation", 400);
      const entries = body.entries;
      if (!entries || typeof entries !== "object" || Array.isArray(entries) || Object.keys(entries).length > 5000) throw new CoreError("validation", 400);
      const cleanEntries: Record<string, import("./core").I18nImportEntry> = {};
      for (const [key, value] of Object.entries(entries)) {
        if (!I18N_KEY_RE.test(key) || !value || typeof value !== "object" || Array.isArray(value)) throw new CoreError("validation", 400);
        const entry = value as Record<string, unknown>; onlyFields(entry, ["translations", "remark"]);
        if (!isTranslations(entry.translations) || Object.keys(entry.translations).some(locale => !I18N_LOCALE_RE.test(locale)) || (entry.remark !== undefined && entry.remark !== null && (typeof entry.remark !== "string" || entry.remark.length > 255))) throw new CoreError("validation", 400);
        cleanEntries[key] = { translations: entry.translations, ...(typeof entry.remark === "string" ? { remark: entry.remark } : {}) };
      }
      const input: import("./core").I18nImportInput = { namespace, entries: cleanEntries, mode: body.mode };
      if (preview) return json(await i18nPreviewImport(token!, input));
      if (typeof body.previewDigest !== "string" || !/^[a-f0-9]{64}$/.test(body.previewDigest) || typeof body.previewToken !== "string" || body.previewToken.length < 1 || body.previewToken.length > 2048) throw new CoreError("validation", 400);
      return json(await i18nImport(token!, { ...input, expectedNamespaceRevision: requiredRevision(body.expectedNamespaceRevision, 0), previewDigest: body.previewDigest, previewToken: body.previewToken }));
    }

    throw new CoreError("notFound", 404);
  } catch (error) {
    const failure = error instanceof CoreError ? error : new CoreError("unavailable");
    let cookie: string | undefined;
    if (failure.kind === "unauthenticated") { try { cookie = sessionHeader("", 0); } catch {} }
    const bodyOut: Record<string, unknown> = { error: failure.kind };
    if (failure.protection) bodyOut.protection = failure.protection;
    if (failure.failureCode) bodyOut.failureCode = failure.failureCode;
    if (failure.operationId) bodyOut.operationId = failure.operationId;
    // 结构化载荷透传(失败码/确认清单),不覆盖既有保留字段。
    if (failure.details) {
      for (const [k, v] of Object.entries(failure.details)) if (!(k in bodyOut)) bodyOut[k] = v;
    }
    const backendCode = (error as any)?.code;
    if (backendCode !== undefined) bodyOut.backendCode = backendCode;
    const msg = (error as any)?.message;
    if (typeof msg === "string" && msg !== failure.kind) bodyOut.message = msg;
    const response = json(bodyOut, failure.status, cookie);
    if (failure.protection?.retryAfterSeconds) response.headers.set("Retry-After", String(failure.protection.retryAfterSeconds));
    return response;
  }
}

function requirePerm(user: { perms: string[] }, code: string) {
  if (!user.perms.includes("*") && !user.perms.some(p => matches(p, code))) throw new CoreError("forbidden", 403);
}

function assertJson(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new CoreError("validation", 400);
}

async function readBody(request: Request, maxBytes = 262144): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) throw new CoreError("validation", 400);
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


function parseAdminUserCreate(body: Record<string, unknown>): import("./contracts").AdminUserCreateInput {
  const account = typeof body.account === "string" ? body.account.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!account || account.length < 5 || account.length > 20) throw new CoreError("validation", 400);
  if (!password || password.length < 8 || password.length > 72) throw new CoreError("validation", 400);
  const input: import("./contracts").AdminUserCreateInput = { account, password };
  if (typeof body.fullName === "string" && body.fullName.trim()) input.fullName = body.fullName.trim();
  if (typeof body.email === "string" && body.email.trim()) input.email = body.email.trim();
  if (typeof body.phoneNum === "string" && body.phoneNum.trim()) input.phoneNum = body.phoneNum.trim();
  return input;
}
function parseAdminUserUpdate(body: Record<string, unknown>): import("./contracts").AdminUserUpdateInput {
  const input: import("./contracts").AdminUserUpdateInput = {};
  if (typeof body.fullName === "string") input.fullName = body.fullName.trim();
  if (typeof body.email === "string") input.email = body.email.trim();
  if (typeof body.phoneNum === "string") input.phoneNum = body.phoneNum.trim();
  if (typeof body.avatar === "string") input.avatar = body.avatar.trim();
  if (body.roleIds !== undefined) {
    if (!Array.isArray(body.roleIds) || body.roleIds.some(value => typeof value !== "string" || !/^\d+$/.test(value))) throw new CoreError("validation", 400);
    input.roleIds = [...new Set(body.roleIds as string[])];
  }
  return input;
}

function parseArticleInput(body: Record<string, unknown>, partial = false): Partial<import("./contracts").ArticleInput> {
  const input: Record<string, unknown> = {};
  if (typeof body.title === "string") { const v = body.title.trim(); if (v || !partial) input.title = v; }
  if (typeof body.content === "string") { const v = body.content; if (v || !partial) input.content = v; }
  for (const k of ["summary", "slug", "seoTitle", "seoDescription", "seoKeywords", "translationGroup"] as const) {
    if (typeof body[k] === "string") input[k] = (body[k] as string).trim();
  }
  if (typeof body.categoryId === "number" && Number.isFinite(body.categoryId) && body.categoryId > 0) input.categoryId = Math.floor(body.categoryId);
  if (typeof body.language === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(body.language)) input.language = body.language;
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

function contentCommand(body: Record<string, unknown>, revision = true): import("./contracts").ContentCommand {
  if (typeof body.commandId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.commandId)) throw new CoreError("validation", 400);
  if (revision && (!Number.isSafeInteger(body.expectedRevision) || Number(body.expectedRevision) < 1)) throw new CoreError("validation", 400);
  return { commandId: body.commandId, ...(revision ? { expectedRevision: Number(body.expectedRevision) } : {}) } as import("./contracts").ContentCommand;
}
function positiveVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) throw new CoreError("validation", 400);
  return Number(value);
}

function onlyFields(body: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new CoreError("validation", 400);
}
function requiredRevision(value: unknown, minimum = 1): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) >= 2147483647) throw new CoreError("validation", 400);
  return Number(value);
}
