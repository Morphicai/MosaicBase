/** Local editorial delivery through the signed-in admin's normal BFF, without reading credentials. */
import { readFile, writeFile, mkdtemp, copyFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, join, basename } from 'node:path';
import { articles } from '../content/mosaic-blog/articles.mjs';

const mode = process.argv[2];
if (!['draft', 'preview', 'publish', 'inventory'].includes(mode)) throw Error('Usage: node scripts/mosaic-blog.mjs inventory|draft|preview|publish');
const staging = mode === 'draft' ? await mkdtemp(resolve('packages/mosaic-admin/public/mosaic-editorial-')) : null;
try {
const adminOrigin = 'http://localhost:8090';
let session;
async function rpc(method, params) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (session) headers['mcp-session-id'] = session;
  const response = await fetch('http://127.0.0.1:47729/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(40000) });
  session = response.headers.get('mcp-session-id') || session;
  const source = await response.text();
  const line = source.split('\n').find(line => line.startsWith('data: '));
  const result = JSON.parse(line ? line.slice(6) : source);
  if (result.error || result.result?.isError) {
    const detail = String(result.error?.message || result.result?.content?.find(item => item.type === 'text')?.text || 'Unknown failure');
    throw Error('Local browser command: ' + detail.split('\n')[0].slice(0, 180));
  }
  return result.result;
}
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'mosaic-editorial', version: '1' } });
const tabs = JSON.parse((await rpc('tools/call', { name: 'tab.list', arguments: {} })).content[0].text);
const tab = tabs.filter(tab => tab.projectId === 'mosaic-admin' && new URL(tab.url).origin === adminOrigin).at(-1);
if (!tab) throw Error('Open and sign in to local Administration before editorial delivery.');
async function evaluate(expr) {
  const reply = await rpc('tools/call', { name: 'page.evaluate', arguments: { tabId: tab.tabId, expr } });
  const result = JSON.parse(reply.content[0].text);
  if (!Object.hasOwn(result, 'value')) throw Error('Administration did not return a completed result.');
  return result.value;
}

// This function runs inside the selected Administration tab. It never reads Cookie/token values.
async function deliver(batch, mode, expectedOrigin) {
  if (location.origin !== expectedOrigin) throw Error('Unexpected administration origin');
  const request = async (path, method = 'GET', body) => {
    const response = await fetch('/api/' + path, { method, ...(body instanceof FormData ? { body } : body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw Error(`Editorial request ${method} ${path.split('?')[0]} failed with ${response.status}`);
    return response.json();
  };
  const all = [];
  for (let page = 1; ; page++) {
    const result = await request('articles?page=' + page);
    all.push(...result.items);
    if (page >= result.totalPages) break;
  }
  const categories = (await request('categories')).items;
  if (mode === 'inventory') return { articles: all, categories };
  const result = { articles: [], archived: [], media: [], changed: [] };
  const normalize = html => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('a').forEach(a => a.setAttribute('rel', 'noopener noreferrer'));
    return doc.body.innerHTML;
  };
  let category = categories.find(category => category.code === 'mosaic-base');
  if (!category && mode !== 'draft') throw Error('Prepare the editorial drafts first');
  if (!category) category = await request('categories', 'POST', { name: 'Mosaic Base', code: 'mosaic-base', description: 'Mosaic Base design and practical workflows', sortWeight: 200, config: { maxCoverImages: 1, maxVersions: 10 } });
  const ensureMedia = async item => {
    const matches = (await request('media?accessType=public&keyword=' + encodeURIComponent(item.fileName))).items;
    let media = matches.find(media => media.fileName === item.fileName && media.size === item.size);
    if (!media && mode !== 'draft') throw Error('Prepare the editorial media first');
    if (!media) {
      const form = new FormData();
      const source = await fetch(item.assetPath);
      if (!source.ok) throw Error('Editorial source image unavailable');
      form.append('file', new File([await source.blob()], item.fileName, { type: 'image/png' }));
      form.append('accessType', 'public'); form.append('business', 'mosaic-editorial');
      media = await request('media/upload', 'POST', form);
    }
    result.media.push({ id: media.id, url: media.url, filename: item.fileName, digest: item.digest, size: item.size });
    return media;
  };
  for (const item of batch) {
    const media = await ensureMedia(item);
    const cover = await ensureMedia(item.cover);
    let article = all.find(article => article.slug === item.slug && article.language === item.language);
    const doc = new DOMParser().parseFromString(item.dto.content.replaceAll('__DIAGRAM__', media.url), 'text/html');
    doc.querySelectorAll('img').forEach(image => {
      const anchor = doc.createElement('a');
      anchor.href = image.getAttribute('src');
      anchor.title = item.language === 'zh-CN' ? '查看流程图原图' : 'Open the full-size diagram';
      image.replaceWith(anchor); anchor.append(image);
    });
    const input = { ...item.dto, categoryId: category.id, content: normalize(doc.body.innerHTML), coverImages: [cover.url] };
    if (article) {
      const current = await request('articles/' + article.id);
      if (current.translationGroup !== input.translationGroup) throw Error('An unrelated article already occupies the editorial slug');
      if (mode === 'draft' && (normalize(current.content) !== input.content || current.title !== input.title || current.summary !== input.summary || current.coverImages?.[0] !== cover.url)) {
        article = await request('articles/' + article.id, 'PUT', { ...input, commandId: crypto.randomUUID(), expectedRevision: current.editRevision }); result.changed.push(String(article.id));
      }
    } else {
      if (mode !== 'draft') throw Error('Prepare the editorial drafts first');
      article = await request('articles', 'POST', { ...input, commandId: crypto.randomUUID() }); all.push(article); result.changed.push(String(article.id));
    }
    if (mode === 'publish') {
      const confirmed = await request('articles/' + article.id);
      await request('articles/' + article.id + '/publish', 'POST', { commandId: crypto.randomUUID(), expectedRevision: confirmed.editRevision, versionId: confirmed.versionId });
    }
    result.articles.push({ id: String(article.id), slug: item.slug, language: item.language, title: input.title });
  }
  if (mode === 'cleanup') {
    // Exact seed/editor/Docker fixtures, with source evidence linked in the collection README.
    const retired = [
      ['welcome-to-morphix', 'en-US', 'Welcome to Morphix'],
      ['welcome-to-morphix', 'zh-CN', '欢迎使用 Morphix'],
      ['m2-editor-loop', 'zh-CN', 'M2 编辑器接入文章'],
      ['docker-clean-install-1', 'zh-CN', 'Docker Clean Install Article'],
    ];
    for (const article of all.filter(article => retired.some(([slug, language, title]) => article.slug === slug && article.language === language && article.title === title) && article.status === 'published')) {
      const confirmed = await request('articles/' + article.id);
      await request('articles/' + article.id + '/archive', 'POST', { commandId: crypto.randomUUID(), expectedRevision: confirmed.editRevision }); result.archived.push(String(article.id));
    }
  }
  return result;
}

async function publishPrepared(item, expectedOrigin) {
  if (location.origin !== expectedOrigin) throw Error('Unexpected administration origin');
  const request = async (path, method = 'GET', body) => {
    const response = await fetch('/api/' + path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw Error(`Editorial request failed: ${response.status}`);
    return response.json();
  };
  const page = await request('articles?language=' + item.language + '&keyword=' + encodeURIComponent(item.title));
  const row = page.items.find(row => row.slug === item.slug && row.language === item.language);
  if (!row) throw Error('Prepared editorial draft is missing');
  const current = await request('articles/' + row.id);
  if (current.title !== item.title || current.translationGroup !== item.group || !current.coverImages[0]?.includes(item.coverName)) throw Error('Prepared draft does not match this editorial collection');
  await request('articles/' + row.id + '/publish', 'POST', { commandId: crypto.randomUUID(), expectedRevision: current.editRevision, versionId: current.versionId });
  return { id: String(row.id), slug: item.slug, language: item.language, title: item.title };
}

const batch = [];
for (const article of articles) {
  const hash = createHash('sha256').update('mosaic-editorial:' + article.slug).digest('hex').slice(0, 32);
  const group = `${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20)}`;
  for (const language of ['zh-CN', 'en-US']) {
    const bytes = await readFile(resolve('content/mosaic-blog/diagrams', `${article.diagram}.${language}.png`));
    const digest = createHash('sha256').update(bytes).digest('hex');
    const fileName = `mosaic-${article.diagram}-${language}-${digest.slice(0,12)}.png`;
    if (staging) await copyFile(resolve('content/mosaic-blog/diagrams', `${article.diagram}.${language}.png`), join(staging, fileName));
    const coverBytes = await readFile(resolve('content/mosaic-blog/diagrams', `${article.diagram}-cover.${language}.png`));
    const coverDigest = createHash('sha256').update(coverBytes).digest('hex');
    const coverName = `mosaic-${article.diagram}-cover-${language}-${coverDigest.slice(0,12)}.png`;
    if (staging) await copyFile(resolve('content/mosaic-blog/diagrams', `${article.diagram}-cover.${language}.png`), join(staging, coverName));
    batch.push({ slug: article.slug, language, fileName, size: bytes.length, digest,
      ...(staging ? { assetPath: '/' + basename(staging) + '/' + fileName } : {}),
      cover: { fileName: coverName, size: coverBytes.length, digest: coverDigest, ...(staging ? { assetPath: '/' + basename(staging) + '/' + coverName } : {}) },
      dto: { ...article[language], slug: article.slug, language, translationGroup: group, seoTitle: article[language].title, seoDescription: article[language].summary, sortWeight: 200 - articles.indexOf(article) },
    });
  }
}
if (mode === 'preview') {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const directory = await mkdtemp(join(tmpdir(), 'mosaic-editorial-preview-'));
  try {
    for (const item of batch) {
      // Signed preview URLs stay inside this process and never enter saved reports or stdout.
      const url = await evaluate(`(async()=>{const list=await(await fetch('/api/articles?language=${item.language}&keyword=${encodeURIComponent(item.dto.title)}')).json();const article=list.items.find(a=>a.slug===${JSON.stringify(item.slug)});if(!article)throw Error('Draft missing');const response=await fetch('/api/preview-link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({articleId:article.id,versionId:(await(await fetch('/api/articles/'+article.id)).json()).versionId})});if(!response.ok)throw Error('Preview unavailable');return (await response.json()).url;})()`);
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      try {
        await page.goto(url); await page.getByRole('heading', { level: 1, name: item.dto.title, exact: true }).waitFor();
        await page.locator('article img').first().waitFor();
        await page.waitForFunction(() => [...document.querySelectorAll('article img')].every(image => image.complete && image.naturalWidth > 0 && Number(getComputedStyle(image).opacity) > 0.99));
        await page.screenshot({ path: join(directory, `${item.slug}.${item.language}.png`), fullPage: true, animations: 'disabled' });
        await page.setViewportSize({ width: 360, height: 780 });
        if (!await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)) throw Error('Preview overflows at 360px');
      } catch { throw Error(`Editorial preview failed for ${item.slug}/${item.language}; signed URL omitted.`); }
      finally { await page.close(); }
    }
    console.log(JSON.stringify({ previews: batch.length, artifacts: directory }));
  } finally { await browser.close(); }
} else {
  let result;
  if (mode === 'inventory') result = await evaluate(`(${deliver.toString()})([],"inventory",${JSON.stringify(adminOrigin)})`);
  else {
    result = { articles: [], archived: [], media: [], changed: [] };
    // Bound each browser command to one article so uploads cannot exceed bridge limits.
    for (const item of mode === 'publish' ? [...batch].reverse() : batch) {
      if (mode === 'publish') {
        const prepared = { slug: item.slug, language: item.language, title: item.dto.title, group: item.dto.translationGroup, coverName: item.cover.fileName };
        result.articles.push(await evaluate(`(${publishPrepared.toString()})(${JSON.stringify(prepared)},${JSON.stringify(adminOrigin)})`));
        continue;
      }
      const next = await evaluate(`(${deliver.toString()})(${JSON.stringify([item])},${JSON.stringify(mode)},${JSON.stringify(adminOrigin)})`);
      for (const key of Object.keys(result)) result[key].push(...next[key]);
    }
    if (mode === 'publish') {
      const cleanup = await evaluate(`(${deliver.toString()})([],"cleanup",${JSON.stringify(adminOrigin)})`);
      result.archived.push(...cleanup.archived);
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'mosaic-editorial-'));
  await writeFile(join(directory, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ mode, ...result, artifacts: directory }));
}
} finally {
  if (staging) await rm(staging, { recursive: true, force: true });
}
