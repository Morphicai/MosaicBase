// Explicit Content page install. Core bootstrap creates the service identity.
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { parseRoutePattern, compareRouteSpecificity, matchRoutePattern } from '@mosaic-base/common';
import { OFFICIAL_MF_GENERATIONS, officialMfIdForGeneration, officialMfProducer } from '@mosaic-base/common/dist/utils/official-mf-catalog.js';
import { contentServiceKey as owner, contentAssets as assets, contentBlog as blog } from './content-blog-routes.mjs';
const sections = [
  ['zone-content-news', '/news/*', '/news', 'News'],
  ['zone-content-announcements', '/announcements/*', '/announcements', 'Announcements'],
  ['zone-content-articles', '/article/*', '/article', 'Articles'],
];
const compatibility = [
  ['zone-content-blog-locale', '/:locale/blog/*', ''],
  ['zone-content-preview', '/:locale/preview/*', ''],
];
const routedToContent = row => row.gatewayTargets?.page?.serviceKey === owner;
const pageIds = new Map([blog, ...sections, ...compatibility].map((row, index) =>
  [row[0], ['blog', 'news', 'announcements', 'articles', 'locale', 'preview'][index]]));
const knownBlogRows = new Set(pageIds.keys());

function intersection(a, b) {
  const segments = [];
  for (let i = 0; i < Math.max(a.segments.length, b.segments.length); i++) {
    const left = a.segments[i], right = b.segments[i];
    if (left?.kind === 'wildcard' || right?.kind === 'wildcard') {
      const remainder = (left?.kind === 'wildcard' ? b : a).segments.slice(i);
      segments.push(...remainder.filter(part => part.kind !== 'wildcard').map(part => part.kind === 'static' ? part.value : 'en-US'));
      break;
    }
    if (!left || !right) return null;
    if (left.kind === 'static' && right.kind === 'static' && left.value !== right.value) return null;
    segments.push(left.kind === 'static' ? left.value : right.kind === 'static' ? right.value : 'en-US');
  }
  return '/' + segments.join('/');
}

function preflight(rows, entry) {
  const [key, pattern, basePath] = entry;
  const target = parseRoutePattern(pattern);
  for (const row of rows) {
    if (row.key === key) {
      if (!routedToContent(row) || row.pathPattern !== pattern || (row.gatewayTargets.page.basePath || '') !== basePath)
        throw new Error('Service key already belongs to a different registration: ' + key);
      continue;
    }
    if (row.entryType !== 'zone' || !row.pathPattern) continue;
    const other = parseRoutePattern(row.pathPattern);
    if (!other) continue;
    const overlap = intersection(target, other);
    const sameSpace = target.shape === other.shape;
    // The compatibility routes serve locale names, not arbitrary parameter values such as content-static.
    const includesLocale = pattern.startsWith('/:locale/') || row.pathPattern.startsWith('/:locale/');
    const validLocale = !includesLocale || /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(overlap?.split('/')[1] ?? '');
    const genuineOverlap = validLocale && overlap !== null && matchRoutePattern(other, overlap) && matchRoutePattern(target, overlap);
    if (sameSpace || (genuineOverlap && row.enabled !== false && compareRouteSpecificity(other, target) > 0))
      throw new Error(pattern + ' is occupied by ' + row.key + ' (' + row.pathPattern + ')');
  }
}

export async function configureContentBlog({ origin, token, category, sectionCategories = [], mode = 'install', pathMode, entryName, request = fetch, wait = delay }) {
  const base = new URL(origin);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash || !token)
    throw new Error('Set MOSAIC_PORTAL_PUBLIC_URL and MOSAIC_CONTENT_ADMIN_TOKEN');
  if (!['install', 'sections', 'status', 'disable', 'enable', 'compat'].includes(mode)) throw new Error('Use install, sections, status, disable, enable or compat');
  if (pathMode !== undefined && !['declared', 'internal'].includes(pathMode)) throw new Error('Invalid Blog path mode');
  if (entryName !== undefined && !/^[a-z][a-z0-9-]{0,49}$/.test(entryName)) throw new Error('Invalid Blog entry name');
  const headers = { Authorization: token.startsWith('Bearer ') ? token : 'Bearer ' + token };
  async function api(path, method = 'GET', data) {
    const response = await request(new URL('/api/' + path, base), { method, headers: { ...headers, ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}), redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(method + ' ' + path + ' failed (' + response.status + ')');
    const result = await response.json();
    if (result.code !== 200) throw new Error(method + ' ' + path + ' rejected (code ' + result.code + ')');
    return result.data;
  }
  const list = () => api('system/services');
  const initial = await list();
  const owned = row => routedToContent(row) || row.key === owner;
  const legacyDocs = initial.find(row => owned(row) && row.pathPattern === '/docs/*');
  if (mode === 'status') {
    return { state: legacyDocs ? 'legacy-docs-attached' : 'current', entries: initial.filter(owned).map(({ key, pathPattern, enabled }) => ({ key, pathPattern, enabled })) };
  }
  if (legacyDocs) throw new Error('Legacy /docs still belongs to Content. Keep the old combination until the official site takes over.');
  const identity = initial.find(row => row.key === owner);
  if (!identity || identity.entryType !== 'none' || identity.enabled === false || identity.pathPattern)
    throw new Error('Content identity is not prepared; start the Content-only Compose overlay first.');
  const registered = initial.filter(row => knownBlogRows.has(row.key) && routedToContent(row));
  const existing = registered.find(row => row.key === blog[0]);
  const current = identity.declarationManaged ? await api('system/application-declarations/' + owner) : undefined;
  const primary = current?.activePageEntries.find(row => row.entryId === 'blog');
  if (mode === 'disable') {
    if (primary) {
      await api('system/application-declarations/' + owner + '/pages/enabled', 'POST', {
        expectedServiceId: current.serviceId, expectedRevision: current.serviceRevision, enabled: false,
      });
    } else {
      for (const route of [blog, ...sections, ...compatibility]) {
        const row = registered.find(item => item.key === route[0] && item.enabled !== false);
        if (!row) continue;
        preflight(initial, route);
        const fields = ['name', 'baseUrl', 'healthPath', 'metricsPath', 'toolsPath', 'entryType', 'pathPattern', 'parentKey'];
        await api('system/services/' + row.key, 'PUT', { ...Object.fromEntries(fields.map(key => [key, row[key]])),
          enabled: false, expectedServiceId: row.id, expectedRevision: row.configurationRevision });
      }
    }
    return { state: 'disabled', routes: registered.map(row => row.pathPattern) };
  }
  const resolvedMode = pathMode ?? (primary?.pathPattern.startsWith('/_apps/') ? 'internal' : 'declared');
  const selected = [blog, ...[...sections, ...compatibility].filter(route =>
    registered.some(row => row.key === route[0]) ||
    (mode === 'sections' ? sections : mode === 'compat' ? compatibility : []).includes(route))];
  const disabled = selected.filter(route => mode !== 'enable' &&
    registered.find(row => row.key === route[0])?.enabled === false).map(route => pageIds.get(route[0]));
  const entry = resolvedMode === 'internal' ? 'mapped-only' : blog[1];
  if (mode === 'enable' && !existing) throw new Error('Install Blog before restoring it.');
  if (mode === 'compat' && (!existing || existing.enabled === false)) throw new Error('Enable Blog before adding compatibility routes.');
  const routes = selected.filter(route => route !== blog || resolvedMode === 'declared');
  for (const route of [...(resolvedMode === 'declared' ? [assets] : []), ...routes]) {
    const managed = current?.activePageEntries.find(item => item.key === route[0]);
    if (!managed) preflight(initial, route);
    const target = route === assets ? [route[0], '/content-static/*', route[2]] : route;
    const otherRows = initial.filter(row => row.key !== route[0]);
    preflight(otherRows, target);
  }

  if (current?.state === 'stopped') throw new Error('Restore the Blog application in Services before configuring its pages.');
  if (current?.state === 'active' && !pathMode && !entryName &&
      selected.every(route => current.activePageEntries.some(row => row.key === route[0] && row.enabled === !disabled.includes(pageIds.get(route[0]))))) {
    return { state: disabled.includes('blog') ? 'already-disabled' : 'ready', entry };
  }
  if (!category?.trim()) throw new Error('Set MOSAIC_CONTENT_BLOG_CATEGORY to an existing leaf category.');
  const source = await api('category/code/' + encodeURIComponent(category.trim()));
  if (source.code !== category.trim() || !Array.isArray(source.children) || (!existing && source.children.length))
    throw new Error('The Blog source must be an existing leaf category.');
  if (mode === 'sections') {
    const codes = [...new Set(sectionCategories.map(code => code?.trim()).filter(Boolean))];
    if (codes.length > 24) throw new Error('Choose at most 24 article category codes.');
    for (const code of codes.filter(code => code !== category.trim())) {
      const configured = await api('category/code/' + encodeURIComponent(code));
      if (configured.code !== code) throw new Error('Unknown content category: ' + code);
    }
  }
  const registry = await api('public/mf/registry?format=3');
  if (registry?.target !== 'browser' || !OFFICIAL_MF_GENERATIONS.includes(registry?.generation))
    throw new Error('Content requires a supported official Browser MF projection.');
  const generation = registry.generation;
  const [shell, locale, articles] = ['mosaic.shell', 'mosaic.locale', 'mosaic.content.articles']
    .map(id => registry.capabilities?.[officialMfIdForGeneration(generation, id)]);
  const shellProducer = officialMfProducer(generation, 'shell');
  const contentProducer = officialMfProducer(generation, 'content');
  if (!shell?.entry || shell.producer !== shellProducer || !locale?.entry || locale.producer !== shellProducer ||
      !articles?.entry || articles.producer !== contentProducer)
    throw new Error('Content requires the official Shell, locale and article capabilities.');

  for (let attempt = 0; ; attempt++) {
    const status = (await api('system/services/status')).find(item => item.key === owner);
    if (status?.ok && status.baseUrl === identity.baseUrl && Date.now() - Date.parse(status.checkedAt) < 30000) break;
    if (attempt === 10) throw new Error('Content health check has not passed; inspect Services status and retry.');
    await wait(1800);
  }
  const manifests = [...new Set([shell.entry, articles.entry])];
  for (let attempt = 0; ; attempt++) {
    const verified = await Promise.all(manifests.map(async path => {
      try {
        const options = { signal: AbortSignal.timeout(3500), redirect: 'error' };
        const response = await request(new URL(path, base), options);
        if (!response.ok) return false;
        const manifest = await response.json(), name = manifest.metaData?.remoteEntry?.name;
        if (!Array.isArray(manifest.exposes) || !/^[\w.-]+\.js$/.test(name ?? '')) return false;
        const script = await request(new URL(name, response.url || new URL(path, base)), { ...options, method: 'HEAD' });
        return script.ok && /javascript/i.test(script.headers.get('content-type') ?? '');
      } catch { return false; }
    }));
    if (verified.every(Boolean)) break;
    if (attempt === 40) throw new Error('Content browser assets are unavailable through Portal; retry after fixing resource routing.');
    await wait(1800);
  }
  if (mode === 'enable' && primary && !pathMode && !entryName) {
    await api('system/application-declarations/' + owner + '/pages/enabled', 'POST', {
      expectedServiceId: current.serviceId, expectedRevision: current.serviceRevision, enabled: true,
    });
    return { state: 'ready', entry };
  }
  const candidate = await api('system/application-declarations', 'POST', { origin: identity.baseUrl, expectedAppKey: owner });
  if (candidate.key !== owner || !candidate.candidate || candidate.error) throw new Error('The Blog V2 declaration is not available.');
  await api('system/application-declarations/' + owner + '/approve', 'POST', {
    expectedServiceId: candidate.serviceId, expectedRevision: candidate.serviceRevision,
    expectedSourceRevision: candidate.sourceRevision, expectedDeploymentAttempt: candidate.deploymentAttempt,
    expectedFingerprint: candidate.candidate.integrationFingerprint,
    grants: ['shell-config:read'], selectedPages: selected.map(route => pageIds.get(route[0])),
    disabledPages: disabled, primaryAssets: resolvedMode === 'declared' ? ['assets'] : [],
    pageEntries: [{ id: 'blog', name: entryName ?? primary?.pageEntryName ?? (resolvedMode === 'internal' ? 'mosaic-blog' : 'blog'),
      portalVisibility: resolvedMode === 'internal' ? 'mapped-only' : (pathMode ? 'primary' : primary?.portalVisibility ?? existing?.portalVisibility ?? 'primary'), pathMode: resolvedMode }],
  });
  return { state: disabled.includes('blog') ? 'already-disabled' : 'ready',
    entry, ...(mode === 'sections' ? { routes: selected.map(route => route[1]) } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const token = process.argv.includes('--token-stdin') ? readFileSync(0, 'utf8').trim() : process.env.MOSAIC_CONTENT_ADMIN_TOKEN;
    const result = await configureContentBlog({ origin: process.env.MOSAIC_CONTENT_PORTAL_URL || process.env.MOSAIC_PORTAL_PUBLIC_URL || 'http://localhost:8086',
      token, category: process.env.MOSAIC_CONTENT_BLOG_CATEGORY, mode: process.argv[2],
      pathMode: process.env.MOSAIC_CONTENT_BLOG_PATH_MODE, entryName: process.env.MOSAIC_CONTENT_BLOG_ENTRY_NAME, sectionCategories: [
        process.env.MOSAIC_CONTENT_NEWS_CATEGORY, process.env.MOSAIC_CONTENT_ANNOUNCEMENTS_CATEGORY,
        ...(process.env.MOSAIC_CONTENT_ARTICLE_CATEGORIES ?? '').split(','),
      ] });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
