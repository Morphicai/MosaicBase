// Explicit Content page install. Core bootstrap creates the service identity.
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { parseRoutePattern, compareRouteSpecificity, matchRoutePattern } from '@mosaic-base/common';
import { OFFICIAL_MF_GENERATIONS, officialMfIdForGeneration, officialMfProducer } from '@mosaic-base/common/dist/utils/official-mf-catalog.js';
import { contentServiceKey as owner, contentAssets as assets, contentBlog as blog, contentPage } from './content-blog-routes.mjs';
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
const knownBlogRows = new Set([blog, ...sections, ...compatibility].map(row => row[0]));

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

export async function configureContentBlog({ origin, token, category, sectionCategories = [], mode = 'install', request = fetch, wait = delay }) {
  const base = new URL(origin);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash || !token)
    throw new Error('Set MOSAIC_PORTAL_PUBLIC_URL and MOSAIC_CONTENT_ADMIN_TOKEN');
  if (!['install', 'sections', 'status', 'disable', 'enable', 'compat'].includes(mode)) throw new Error('Use install, sections, status, disable, enable or compat');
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
  const selected = mode === 'compat' ? compatibility : [blog, ...(mode === 'sections' ? sections : mode === 'enable'
    ? [...sections, ...compatibility].filter(route => registered.some(row => row.key === route[0])) : [])];
  const existing = initial.find(row => row.key === blog[0]);
  if (existing) preflight(initial, blog);
  const pageFor = route => contentPage(identity.baseUrl, route);
  function setEnabled(row, enabled) {
    const fields = ['name', 'baseUrl', 'healthPath', 'metricsPath', 'toolsPath', 'entryType', 'pathPattern', 'parentKey'];
    return api('system/services/' + row.key, 'PUT', { ...Object.fromEntries(fields.map(key => [key, row[key]])),
      enabled, expectedServiceId: row.id, expectedRevision: row.configurationRevision });
  }
  if (mode === 'disable') {
    for (const row of registered.filter(row => row.enabled !== false)) {
      await setEnabled(row, false);
    }
    return { state: 'disabled', routes: registered.map(row => row.pathPattern) };
  }
  if (mode === 'enable' && !existing) throw new Error('Install Blog before restoring it.');
  if (mode === 'compat' && (!existing || existing.enabled === false)) throw new Error('Enable Blog before adding compatibility routes.');
  if (mode === 'install' && existing?.enabled === false)
    return { state: 'already-disabled', entry: blog[1] };
  for (const route of [assets, ...selected]) preflight(initial, route);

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
  const assetRow = initial.find(row => row.key === assets[0]);
  if (assetRow?.enabled === false) throw new Error('The Content asset registration is disabled.');
  if (!assetRow) await api('system/services', 'POST', pageFor(assets));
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
  // Recheck fresh rows after waiting for readiness. A concurrently-created row is never overwritten.
  for (const entry of selected) {
    const rows = await list();
    preflight(rows, entry);
    const row = rows.find(item => item.key === entry[0]);
    if (!row) await api('system/services', 'POST', pageFor(entry));
    else if (mode === 'enable' && row.enabled === false)
      await setEnabled(row, true);
  }
  return { state: 'ready', entry: blog[1], ...(mode === 'sections' ? { routes: selected.map(route => route[1]) } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const token = process.argv.includes('--token-stdin') ? readFileSync(0, 'utf8').trim() : process.env.MOSAIC_CONTENT_ADMIN_TOKEN;
    const result = await configureContentBlog({ origin: process.env.MOSAIC_CONTENT_PORTAL_URL || process.env.MOSAIC_PORTAL_PUBLIC_URL || 'http://localhost:8086',
      token, category: process.env.MOSAIC_CONTENT_BLOG_CATEGORY, mode: process.argv[2], sectionCategories: [
        process.env.MOSAIC_CONTENT_NEWS_CATEGORY, process.env.MOSAIC_CONTENT_ANNOUNCEMENTS_CATEGORY,
        ...(process.env.MOSAIC_CONTENT_ARTICLE_CATEGORIES ?? '').split(','),
      ] });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
