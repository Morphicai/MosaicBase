import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { verifyGatewayContext, MosaicServerSdk } from '@mosaic-base/server-sdk';
import { matches } from '@mosaic-base/permission';
import { bindRegistryPair, fallbackLocale, officialCapability, officialModule, readRequestLocale, startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import { createPublicNavigationV2 } from '@mosaic-base/shell/navigation';
import sanitizeHtml from 'sanitize-html';
import { CommentError, openComments } from './comments-store.mjs';
import { contentLanguage, isArticleId, legacyScope, neutralScope, parseBlogPage, resolveNeutralArticle } from './blog-routing.mjs';

const { MOSAIC_API_URL: apiBaseUrl, MOSAIC_APP_ID: appId, MOSAIC_SERVICE_KEY: serviceKey,
  MOSAIC_SERVICE_IDENTITY_SECRET: identity, BLOG_CATEGORY: categoryCode,
  BLOG_PUBLIC_ORIGIN, BLOG_COMMENT_DB = '/data/comments.sqlite', BLOG_AUTH_REALM = 'default-client', PORT = '3100' } = process.env;
if (!apiBaseUrl || !appId || !serviceKey || !identity || !categoryCode || !BLOG_PUBLIC_ORIGIN) {
  throw new Error('Mosaic API, app, service identity and blog category must be configured');
}
const publicOrigin = new URL(BLOG_PUBLIC_ORIGIN).origin;
if (publicOrigin !== BLOG_PUBLIC_ORIGIN || !/^https?:/.test(publicOrigin)) throw new Error('BLOG_PUBLIC_ORIGIN must be an HTTP origin');
process.umask(0o077);
const adminKey = 'mosaic-blog-comments', publicScope = 'mosaic-blog';
const runtimeDeployment = process.env.MOSAIC_DEPLOYMENT_IDENTITY;
const applicationDeclaration = {
  manifestVersion: 2, appKey: 'mosaic-blog', name: 'Mosaic Blog', healthPath: '/healthz',
  entries: [
    { id: 'blog', type: 'page', pathPattern: '/blog/*' },
    { id: 'localized-blog', type: 'page', pathPattern: '/:locale/blog/*' },
    { id: 'comments-api', type: 'publicApi', scope: publicScope, basePath: '/' },
    { id: 'comments-admin', type: 'admin', scope: adminKey, embedPath: '/manage/comments', permission: 'comments:read', menuTitle: '博客评论' },
  ],
  permissions: { comments: ['read', 'write'] },
  requests: [
    { code: 'shell-config:read', reason: 'Load the approved content and authentication SDKs.' },
    { code: 'auth:introspect', reason: 'Verify the limited identity used for comment moderation.' },
  ],
};
const pageScope = (gate, scope) => gate?.plane === 'page' &&
  (gate.scope === scope || gate.scope === (scope === neutralScope ? 'blog' : 'zone'));
const platform = new MosaicServerSdk({ baseUrl: apiBaseUrl, serviceKey, serviceIdentitySecret: identity, cacheTtlMs: 0 });
const comments = openComments(BLOG_COMMENT_DB);
const siteNavigation = createPublicNavigationV2(apiBaseUrl);
const adminAssets = new Map([
  ['/manage/comments/admin-embed.js', readFileSync(createRequire(import.meta.url).resolve('@mosaic-base/admin-embed'))],
  ['/manage/comments/assets/comments-admin.js', readFileSync(new URL('./comments-admin.js', import.meta.url))],
]);
const adminHtml = readFileSync(new URL('./comments-admin.html', import.meta.url));
const blogAuthJs = readFileSync(new URL('./public/blog-auth.js', import.meta.url));
const loader = createNodeModuleLoader({ timeoutMs: 5000 });
let bootstrap;
function getBootstrap() {
  bootstrap ??= platform.getRegistrySnapshot(undefined, { format: 3 }).then(snapshot => bindRegistryPair(snapshot, appId))
    .catch(error => { bootstrap = undefined; throw error; });
  return bootstrap;
}

async function withShell(read, host) {
  const { node } = await getBootstrap();
  const key = id => officialCapability(node, id);
  const shell = await startShell({ bootstrap: node, loader, host: { apiBaseUrl, ...host?.(key) } });
  try { return await read(shell, key); }
  finally { await shell.dispose(); }
}
const withSdk = (key, read, host) => withShell(async (shell, native) => read(await shell.getSdk(native(key))), host);
const readArticles = read => withSdk('mosaic.content.articles',read);
async function reader(req) {
  const cookie = String(req.headers.cookie ?? '').split(';').map(value => value.trim())
    .find(value => value.startsWith('clientAccessToken='));
  if (!cookie) return null;
  const auth = await withSdk('mosaic.auth', sdk => sdk.getUser(), key => ({
    httpPolicies: { [key('mosaic.auth')]: { headers: { Cookie: cookie } } },
    capabilityOptions: { [key('mosaic.auth')]: { realmKey: BLOG_AUTH_REALM } },
  }));
  if (auth.error) {
    if (auth.error.status === 401) return null;
    throw new CommentError(503,'IDENTITY_UNAVAILABLE');
  }
  return auth.data.user;
}
async function commentModerator(req, permission) {
  const token = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) throw new CommentError(401,'DELEGATION_REQUIRED');
  const auth = await platform.introspect(token,'admin',serviceKey);
  if (!auth.active || auth.embed?.scope !== adminKey
    || auth.embed?.serviceKey !== serviceKey || !auth.user?.id) throw new CommentError(403,'DELEGATION_REQUIRED');
  const namespace = auth.embed.ownerKey === adminKey ? adminKey : serviceKey;
  if (!auth.perms?.some(code => matches(code,namespace + ':comments:' + permission))) throw new CommentError(403,'PERMISSION_REQUIRED');
  return auth;
}

const commentPaths = {
  admin:'/manage/comments', manifest:'/manage/comments/.well-known/mosaic-manifest',
};
async function readBody(req, type) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== type) throw new CommentError(415,'UNSUPPORTED_MEDIA_TYPE');
  let size = 0, chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn:false })) {
    size += chunk.length;
    if (size <= 16384) chunks.push(chunk);
    else chunks = [];
    if (size > 32768) { req.resume(); break; }
  }
  if (size > 16384) throw new CommentError(413,'BODY_TOO_LARGE');
  return Buffer.concat(chunks).toString('utf8');
}
function json(res, status, result) {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff' }).end(JSON.stringify(result));
}
async function adminComments(req, res, url, gate) {
  if (gate?.plane !== 'admin' || gate.scope !== adminKey) return json(res,403,{error:'ADMIN_GATEWAY_REQUIRED'});
  const path = url.pathname;
  if (req.method === 'GET' && adminAssets.has(path)) return res.writeHead(200, {
    'Content-Type':'application/javascript; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
  }).end(adminAssets.get(path));
  if (req.method === 'GET' && [commentPaths.admin,commentPaths.admin + '/'].includes(path)) {
    await commentModerator(req,'read');
    return res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store' }).end(adminHtml);
  }
  if (req.method === 'GET' && path === commentPaths.admin + '/api/comments') {
    const auth = await commentModerator(req,'read');
    const status = url.searchParams.get('status') ?? 'pending';
    const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : null;
    return json(res,200,{...comments.list(status,before),
      canWrite: auth.perms.some(code => matches(code,(auth.embed.ownerKey === adminKey ? adminKey : serviceKey) + ':comments:write')) });
  }
  const match = /^\/manage\/comments\/api\/comments\/([1-9]\d*)$/.exec(path);
  if (req.method === 'POST' && match) {
    const auth = await commentModerator(req,'write');
    const raw = await readBody(req,'application/json');
    let payload;
    try { payload = JSON.parse(raw); } catch { throw new CommentError(400,'INVALID_ACTION'); }
    if (!payload || Object.keys(payload).some(key => !['action','revision'].includes(key))) throw new CommentError(400,'INVALID_ACTION');
    comments.moderate({id:Number(match[1]),revision:payload.revision,action:payload.action,moderator:auth.user.id});
    return json(res,200,{ok:true});
  }
  return json(res,404,{error:'NOT_FOUND'});
}

const copy = {
  'zh-CN': { title: '发布手记', label: 'MOSAIC 博客', home: '返回首页', intro: '从开发到上线，记录每一次发布。',
    empty: '还没有发布文章。', prev: '上一页', next: '下一页', back: '返回文章列表', notFound: '没有找到这篇文章', unavailable: '暂时无法加载文章，请稍后刷新。',
    language: '语言', savingLanguage: '正在切换语言…', saveFailed: '保存语言失败，请重试。',
    viewFailed: '语言已保存，但内容加载失败。请重新选择该语言以重试。', sourceFallback: '该文章暂无当前语言的译文，以下为已发布的原文。' },
  'en-US': { title: 'Release journal', label: 'MOSAIC BLOG', home: 'Back to Mosaic', intro: 'Notes on building, shipping and running applications.',
    empty: 'No articles have been published yet.', prev: 'Previous', next: 'Next', back: 'All articles', notFound: 'Article not found', unavailable: 'The blog is temporarily unavailable. Try refreshing shortly.',
    language: 'Language', savingLanguage: 'Switching language…', saveFailed: 'Language could not be saved. Try again.',
    viewFailed: 'Language saved, but the content could not load. Select the language again to retry.', sourceFallback: 'This article is not available in your selected language. The published original is shown below.' },
};
const commentCopy = {
  'zh-CN': { heading:'评论', empty:'还没有公开评论。', signIn:'登录后发表评论', author:'读者', label:'你的评论',
    hint:'最多 1,000 字。提交后由管理员审核。', submit:'提交评论', pending:'评论已提交，等待审核。', unavailable:'暂时无法验证登录状态，请刷新后再试。',
    dialog:'登录 Mosaic', close:'关闭登录弹窗', fallback:'使用完整登录页', logout:'退出登录',
    loading:'正在加载登录方式…', dialogUnavailable:'登录暂不可用，可以使用下方的完整登录页。',
    signingOut:'正在退出登录…', logoutFailed:'退出登录未确认，请稍后重试。', signingIn:'正在确认登录状态…' },
  'en-US': { heading:'Comments', empty:'No public comments yet.', signIn:'Sign in to comment', author:'Reader', label:'Your comment',
    hint:'Up to 1,000 characters. Comments are reviewed before publication.', submit:'Submit comment', pending:'Comment submitted for review.', unavailable:'Unable to verify your session. Refresh to try again.',
    dialog:'Sign in to Mosaic', close:'Close sign-in dialog', fallback:'Use the full sign-in page', logout:'Sign out',
    loading:'Loading sign-in methods…', dialogUnavailable:'The dialog is unavailable. You can use the full sign-in page below.',
    signingOut:'Signing out…', logoutFailed:'Sign-out could not be confirmed. Please try again.', signingIn:'Confirming your session…' },
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const uiLanguage = locale => locale.startsWith('zh') ? 'zh-CN' : 'en-US';
function mergeCopy(local, messages, prefix) {
  return Object.fromEntries(Object.entries(local).map(([key, fallback]) => [
    key, Object.hasOwn(messages, prefix + key) ? messages[prefix + key] : fallback,
  ]));
}
function presentation(preference, fixedLanguage, messages = {}, canSetLocale = false) {
  const language = uiLanguage(fixedLanguage ?? preference.locale), commentsLanguage = uiLanguage(preference.locale);
  return { preference, language, commentsLanguage, canSetLocale,
    copy: mergeCopy(copy[language], fixedLanguage ? {} : messages, 'blog.'),
    comments: mergeCopy(commentCopy[commentsLanguage], messages, 'comments.'),
  };
}
async function readPresentation(req, fixedLanguage) {
  const fallback = fallbackLocale();
  if (fixedLanguage) fallback.locale = fixedLanguage;
  try {
    const { node, browser } = await getBootstrap();
    if (!officialModule(node, 'mosaic.locale')?.enabled) return presentation(fallback, fixedLanguage);
    const initial = await readRequestLocale({ apiBaseUrl, headers: { get(name) {
      const value = req.headers[name];
      return Array.isArray(value) ? value.join(', ') : value ?? null;
    } } });
    return await withShell(async shell => {
      const locale = await shell.getSdk(officialCapability(node, 'mosaic.locale'));
      const preference = { ...initial, locale: locale.getLocale(), supportedLocales: locale.getSupportedLocales() };
      const canSetLocale = !fixedLanguage && officialModule(browser, 'mosaic.locale')?.enabled === true;
      let messages = {};
      try {
        if (officialModule(node, 'mosaic.i18n')?.enabled) messages = await (await shell.getSdk(officialCapability(node, 'mosaic.i18n'))).load('mosaic-blog', preference.locale);
      } catch { /* Keep the bundled interface when translations are unavailable. */ }
      return presentation(preference, fixedLanguage, messages, canSetLocale);
    }, key => ({ capabilityOptions: { [key('mosaic.locale')]: initial, [key('mosaic.i18n')]: { cacheTtlMs: 0 } } }));
  } catch {
    return presentation(fallback, fixedLanguage);
  }
}
const css = `:root{color-scheme:light dark;font:17px/1.65 system-ui,sans-serif;background:#f7f5ee;color:#1b2a23;--line:#d8dcd1;--muted:#486157;--accent:#14503c}
@media(prefers-color-scheme:dark){:root{background:#141d19;color:#ebeee6;--line:#45534c;--muted:#b0c1b7;--accent:#a6dbb6}}
*{box-sizing:border-box}body{margin:0}main,header,footer{width:min(100% - 2.5rem,46rem);margin:auto}
header,footer{padding:1rem 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:1rem;align-items:center}
header{flex-wrap:wrap}
footer{border:0;border-top:1px solid var(--line);font-size:.85rem;color:var(--muted)}main{padding:clamp(2rem,7vw,5rem) 0;min-height:70vh}
h1,h2{line-height:1.15;text-wrap:balance}h1{font:600 clamp(2.3rem,7vw,4.2rem)/1.12 system-ui,sans-serif;margin:.3em 0}
.label,small,time{color:var(--muted);font-size:.85rem;letter-spacing:.045em}a{color:var(--accent);text-underline-offset:.2em}
a:focus-visible{outline:2px solid var(--accent);outline-offset:4px}ul.articles{list-style:none;padding:0;margin:2rem 0}li.entry{border-top:1px solid var(--line);padding:1.1rem 0}
li.entry h2{margin:.35em 0;font-size:1.35rem}p{margin:.55rem 0 1rem}.pagination{display:flex;justify-content:space-between;gap:1rem}
article img{max-width:100%;height:auto}article pre{overflow:auto;padding:1em;border:1px solid var(--line)}article{overflow-wrap:anywhere}
#comments{margin-top:3rem;border-top:1px solid var(--line);padding-top:1.25rem}
.comment-list{list-style:none;margin:1.25rem 0;padding:0}.comment-list li{border-bottom:1px solid var(--line);padding-top:.75rem}
.comment-list p{white-space:pre-wrap;overflow-wrap:anywhere}.comment-list time{margin-left:.7rem}
.comment-form{display:grid;gap:.55rem;margin:1.25rem 0}.comment-form textarea{width:100%;min-height:7rem;padding:.65rem;font:inherit;border:1px solid var(--line);border-radius:.35rem}
.comment-form button{justify-self:start;padding:.45rem .8rem;font:inherit;border:1px solid var(--line);border-radius:.4rem;cursor:pointer}
.comment-form label{font-weight:600}
.comment-session{margin:.6rem 0}.comment-session button{font:inherit;color:var(--accent);background:none;border:0;padding:0;text-decoration:underline;cursor:pointer}
.comment-session span{margin-inline-start:.6rem;color:var(--muted)}
.blog-language{position:relative;margin-inline-start:auto}.blog-language summary{cursor:pointer}
.blog-language-options{position:absolute;inset-inline-end:0;z-index:1;width:max-content;min-inline-size:100%;max-inline-size:min(16rem,calc(100vw - 2.5rem));padding:.35rem;border:1px solid var(--line);border-radius:.4rem;background:Canvas;color:CanvasText}
.blog-language-options button{display:block;width:100%;font:inherit;text-align:start;background:none;color:inherit;border:none;border-radius:.25rem;padding:.3rem .6rem;cursor:pointer}
.blog-language-options button:hover,.blog-language-options button[aria-pressed=true]{background:color-mix(in srgb,CanvasText 10%,Canvas)}
.blog-language-options button:disabled{opacity:.6;cursor:progress}
.blog-language [role=status]{display:block;color:var(--muted);font-size:.85rem;padding-inline:.6rem}
.blog-language [role=status]:empty{display:none}
.blog-login{width:min(26rem,calc(100% - 2rem));max-height:calc(100dvh - 2rem);padding:1.15rem;border:1px solid var(--line);border-radius:.8rem;overflow:auto}
.blog-login::backdrop{background:rgb(12 25 19 / .68)}.blog-login-header{display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-bottom:.65rem}
.blog-login-header strong{font-size:.95rem}.blog-login-header button{font:inherit;font-size:1.3rem;line-height:1;background:none;border:0;cursor:pointer}
.blog-login [data-auth-panel]{min-width:0}.blog-login-footer{margin-top:.8rem;font-size:.88rem}`;

function languagePicker({ preference, copy: t, canSetLocale }) {
  if (!canSetLocale || !preference.supportedLocales.length) return '';
  const name = locale => escape(new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale);
  const options = preference.supportedLocales.map(locale => `<button type="button" data-locale="${escape(locale)}" lang="${escape(locale)}" aria-pressed="${locale === preference.locale}">${name(locale)}</button>`);
  return `<div class="blog-language" data-blog-locale data-snapshot="${escape(JSON.stringify(preference))}" data-saving="${escape(t.savingLanguage)}" data-save-failed="${escape(t.saveFailed)}" data-view-failed="${escape(t.viewFailed)}" hidden>
    <details><summary>${escape(t.language)}: <span lang="${escape(preference.locale)}">${name(preference.locale)}</span></summary>
    <div class="blog-language-options">${options.join('')}<span role="status"></span></div></details></div>`;
}
function headerBody(view) {
  const home = view.homeHref ? `<a href="${escape(view.homeHref)}">${escape(view.copy.home)}</a>` : '';
  return `<span class="label">${escape(view.copy.label)}</span>${home}${languagePicker(view)}`;
}
function layout(language, route, title, header, body, enhanced, runtime) {
  return `<!doctype html><html lang="${escape(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)}</title><style>${css}</style></head><body data-app="${escape(appId)}" data-mf-bootstrap="${escape(JSON.stringify(runtime))}">
  <header>${header}</header>
  <main>${body}</main><footer><span>Mosaic Base</span></footer>
  ${enhanced ? `<script defer src="${route.basePath}/_assets/blog-auth.js"></script>` : ''}</body></html>`;
}
function articleDate(value, locale) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  return `<time datetime="${date.toISOString()}">${new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date)}</time>`;
}
function listBody(result, route, { copy: t, language }, page) {
  const base = route.basePath;
  const list = result.items.map(post => `<li class="entry" lang="${escape(post.language ?? language)}">${articleDate(post.publishedAt, post.language ?? language)}<h2>
    <a href="${base}/${escape(encodeURIComponent(route.neutral ? post.id : post.slug))}">${escape(post.title)}</a></h2>
    ${post.summary ? `<p>${escape(post.summary)}</p>` : ''}</li>`).join('');
  return `<h1>${escape(t.title)}</h1><p>${escape(t.intro)}</p>${list ? `<ul class="articles">${list}</ul>` : `<p>${escape(t.empty)}</p>`}
    <nav class="pagination">${page > 1 ? `<a href="${base}?page=${page - 1}">${escape(t.prev)}</a>` : '<span></span>'}
    ${page < result.totalPages ? `<a href="${base}?page=${page + 1}">${escape(t.next)}</a>` : ''}</nav>`;
}
function detailBody(post, route, { copy: t, preference }) {
  const body = sanitizeHtml(post.content || '', {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img'],
    allowedAttributes: { a: ['href'], img: ['src', 'alt', 'width', 'height'], ol: ['start'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
  });
  const locale = post.language ?? route.language ?? preference.locale;
  return `<p><a href="${route.basePath}">${escape(t.back)}</a></p>
    ${route.neutral && locale !== preference.locale ? `<p>${escape(t.sourceFallback)}</p>` : ''}
    <article lang="${escape(locale)}">${articleDate(post.publishedAt, locale)}<h1>${escape(post.title)}</h1>${body}</article>`;
}
function commentSection(post, route, user, posted, unavailable, { commentsLanguage: language, comments: t }) {
  const text = key => escape(t[key]);
  const locale = post.language ?? route.language;
  const slug = encodeURIComponent(post.slug);
  const page = route.basePath + '/' + (route.neutral ? route.id : slug);
  const submit = `/api/${publicScope}/comments/${encodeURIComponent(locale)}/${slug}${route.neutral ? '?returnArticle=' + route.id : ''}`;
  const rows = comments.listPublic(post.id);
  const approved = rows.map(row => `<li><strong>${escape(row.author_name || t.author)}</strong>${articleDate(row.created_at,language)}<p>${escape(row.body)}</p></li>`).join('');
  const signIn = '/auth?redirect=' + encodeURIComponent(page + '#comments');
  const entry = user ? `<div class="comment-session"><button data-blog-logout type="button" hidden>${text('logout')}</button><span data-auth-status role="status"></span></div>
    <form class="comment-form" action="${escape(submit)}" method="post">
    <label for="comment-body">${text('label')}</label><textarea name="body" id="comment-body" maxlength="1000" required aria-describedby="comment-hint"></textarea>
    <small id="comment-hint">${text('hint')}</small><button type="submit">${text('submit')}</button></form>`
    : unavailable ? `<p role="status">${text('unavailable')}</p><p><a href="${escape(signIn)}">${text('fallback')}</a></p>`
    : `<p><a data-blog-login href="${escape(signIn)}">${text('signIn')}</a></p>
       <dialog class="blog-login" aria-labelledby="blog-login-title">
         <div class="blog-login-header"><strong id="blog-login-title">${text('dialog')}</strong>
           <button type="button" data-close-login aria-label="${text('close')}">×</button></div>
         <p role="status" data-dialog-status hidden></p><div data-auth-panel></div>
         <div class="blog-login-footer"><a href="${escape(signIn)}">${text('fallback')}</a></div>
       </dialog>`;
  const labels = Object.fromEntries(['loading','dialogUnavailable','signingOut','logoutFailed','signingIn','dialog'].map(key => [key, t[key]]));
  return `<section id="comments" lang="${escape(language)}" data-article-id="${escape(post.id)}" data-realm="${escape(BLOG_AUTH_REALM)}" data-auth-labels="${escape(JSON.stringify(labels))}" aria-labelledby="comments-heading"><h2 id="comments-heading">${text('heading')}</h2>
    ${posted ? `<p role="status">${text('pending')}</p>` : ''}${entry}
    ${approved ? `<ul class="comment-list">${approved}</ul>` : `<p>${text('empty')}</p>`}</section>`;
}
const headers = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
  'Vary': 'Accept',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const enhancedHeaders = {...headers,
  'Content-Security-Policy': headers['Content-Security-Policy'] + "; script-src 'self'; connect-src 'self'",
};
const viewType = 'application/vnd.mosaic.blog+json';
function respond(res, code, data, { route, head, enhanced, fragment, runtime }) {
  const responseHeaders = enhanced ? enhancedHeaders : headers;
  if (fragment) {
    return res.writeHead(code, { ...responseHeaders, 'Content-Type': viewType + '; charset=utf-8' }).end(head ? undefined : JSON.stringify(data));
  }
  return res.writeHead(code, responseHeaders).end(head ? undefined : layout(data.language, route, data.title, data.header, data.main, enhanced, runtime));
}

createServer({requestTimeout:15000}, async (req, res) => {
  const head = req.method === 'HEAD';
  let url;
  try { url = new URL(req.url, 'http://blog.local'); } catch { return res.writeHead(400).end(); }
  if (['/healthz',commentPaths.admin + '/healthz'].includes(url.pathname) && (req.method === 'GET' || head)) return res.writeHead(200, {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  }).end(head ? undefined : JSON.stringify({ status: 'ok', app: appId }));
  if (url.pathname === '/.well-known/mosaic-manifest' && (req.method === 'GET' || head)) {
    if (req.headers['x-mosaic-gateway-context']) return res.writeHead(404).end();
    if (/^[a-f0-9]{64}$/.test(runtimeDeployment ?? '')) res.setHeader('X-Mosaic-Deployment-Identity',runtimeDeployment);
    const body = JSON.stringify(applicationDeclaration);
    return res.writeHead(200, { 'Content-Type':'application/json', 'Cache-Control':'no-store' }).end(head ? undefined : body);
  }
  if (req.method === 'GET' && url.pathname === commentPaths.manifest) return json(res,200,{
    manifestVersion:1, name:'博客评论', entryType:'embed', embedPath:'/', menuTitle:'博客评论', healthPath:'/healthz',
    permCode:adminKey + ':comments:read',
    permissions:{ comments:{ purpose:'博客评论审核',actions:{read:{source:'explicit'},write:{source:'explicit'}} } },
  });
  const gate = verifyGatewayContext({
    context: req.headers['x-mosaic-gateway-context'],
    signature: req.headers['x-mosaic-gateway-signature'],
  }, identity, { audience: serviceKey });
  const asset = /^(\/(?:zh-CN\/|en-US\/)?blog)\/_assets\/blog-auth\.js$/.exec(url.pathname);
  if (asset && (req.method === 'GET' || head)) {
    if (!pageScope(gate, asset[1] === '/blog' ? neutralScope : legacyScope)) return res.writeHead(403).end();
    return res.writeHead(200, {'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'})
      .end(head ? undefined : blogAuthJs);
  }
  if (url.pathname === commentPaths.admin || url.pathname.startsWith(commentPaths.admin + '/')) {
    try { return await adminComments(req,res,url,gate); }
    catch (error) {
      if (!(error instanceof CommentError)) console.error('Comment admin unavailable',error.name);
      return json(res,error instanceof CommentError ? error.status : 503,{error:error instanceof CommentError ? error.code : 'UNAVAILABLE'});
    }
  }
  const submit = /^\/comments\/([a-z]{2}(?:-[A-Z]{2})?)\/([^/]+)$/.exec(url.pathname);
  if (submit) {
    if (gate?.plane !== 'publicApi' || gate.scope !== publicScope) return json(res,403,{error:'PUBLIC_GATEWAY_REQUIRED'});
    if (req.method !== 'POST') return res.writeHead(405,{Allow:'POST'}).end();
    try {
      if (req.headers.origin !== publicOrigin || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))
        throw new CommentError(403,'SAME_ORIGIN_REQUIRED');
      const user = await reader(req);
      if (!user) throw new CommentError(401,'SIGN_IN_REQUIRED');
      const [,locale,slug] = submit;
      let decoded;
      try { decoded = decodeURIComponent(slug); } catch { throw new CommentError(404,'ARTICLE_NOT_FOUND'); }
      const post = await readArticles(sdk => sdk.getBySlug(decoded,locale));
      if (post?.category?.code !== categoryCode || (post.language && post.language !== locale)) throw new CommentError(404,'ARTICLE_NOT_FOUND');
      const form = new URLSearchParams(await readBody(req,'application/x-www-form-urlencoded'));
      if ([...form.keys()].length !== 1 || !form.has('body')) throw new CommentError(400,'INVALID_BODY');
      comments.submit({article:post,locale,user,realmKey:BLOG_AUTH_REALM,body:form.get('body')});
      const returnId = url.searchParams.get('returnArticle');
      const returnPath = isArticleId(returnId) ? '/blog/' + returnId : '/' + locale + '/blog/' + encodeURIComponent(post.slug);
      return res.writeHead(303,{
        Location:returnPath + '?comment=pending#comments',
        'Cache-Control':'no-store',
      }).end();
    } catch (error) {
      if (!(error instanceof CommentError)) console.error('Comment submission unavailable',error.name);
      return json(res,error instanceof CommentError ? error.status : 503,{error:error instanceof CommentError ? error.code : 'UNAVAILABLE'});
    }
  }
  if (req.method !== 'GET' && !head) return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  const route = parseBlogPage(url.pathname);
  if (!route) return res.writeHead(404).end();
  if (!pageScope(gate, route.scope)) return res.writeHead(403).end();
  const runtime = await getBootstrap().then(pair => pair.browser, () => null);
  const view = await readPresentation(req, route.language), t = view.copy;
  const fragment = route.neutral && req.headers.accept === viewType;
  const header = headerBody({ ...view, homeHref: await siteNavigation.href('mosaic://').catch(() => null) });
  const render = (code, title, main, detail = false) => respond(res, code, {
    locale: view.preference.locale, language: view.language, title: title + ' · ' + t.title, header, main,
  }, { route, head, fragment, runtime, enhanced: detail || view.canSetLocale });
  const notFound = () => render(404, t.notFound, `<h1>${escape(t.notFound)}</h1><p><a href="${route.basePath}">${escape(t.back)}</a></p>`);
  try {
    if (route.language && view.preference.supportedLocales.length && !view.preference.supportedLocales.includes(route.language)) return notFound();
    if (route.id || route.slug) {
      let post;
      if (route.neutral) post = await readArticles(sdk => resolveNeutralArticle(sdk, route.id, view.preference, categoryCode));
      else {
        let decoded;
        try { decoded = decodeURIComponent(route.slug); } catch { return notFound(); }
        post = await readArticles(sdk => sdk.getBySlug(decoded, route.language));
      }
      if (post?.category?.code !== categoryCode) return notFound();
      const session = await reader(req).then(user => ({ user, unavailable: false })).catch(() => ({ user: undefined, unavailable: true }));
      return render(200, post.title, detailBody(post, route, view)
        + commentSection(post, route, session.user, !fragment && url.searchParams.get('comment') === 'pending' && !!session.user, session.unavailable, view), true);
    }
    const input = Number(url.searchParams.get('page') ?? '1');
    const page = Number.isSafeInteger(input) && input >= 1 && input <= 1000 ? input : 1;
    const result = await readArticles(sdk => sdk.list({ language: route.language ?? contentLanguage(view.preference), categoryCode, page, pageSize: 10 }));
    return render(200, t.title, listBody(result, route, view, page));
  } catch (error) {
    console.error('Blog content unavailable', Number.isInteger(error?.status) ? error.status : error?.name);
    return render(503, t.title, `<h1>${escape(t.title)}</h1><p>${escape(t.unavailable)}</p>`);
  }
}).listen(Number(PORT));
