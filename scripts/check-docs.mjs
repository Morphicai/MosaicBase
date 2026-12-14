#!/usr/bin/env node
/** Validate current guides; frozen evidence retains its original Git context. */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, resolve, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const roots = new Set(['README.md', 'zh-CN/README.md', 'ARCHITECTURE.md', 'ROADMAP.md', 'TASKS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md']);
export function isMaintained(file) {
  if (file.startsWith('docs/history/') || file.startsWith('openspec/changes/archive/') || file.startsWith('packages/brand/design/')) return false;
  if (file.endsWith('.html')) return file.startsWith('docs/');
  if (!file.endsWith('.md')) return false;
  return roots.has(file) || file.startsWith('docs/') || file.startsWith('openspec/') ||
    file.startsWith('packages/') && !file.includes('/vendor/') ||
    file.startsWith('examples/') || file.startsWith('content/') ||
    file.startsWith('.agents/skills/mosaic-app-development/');
}
const stripCode = value => value.replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, '');
export function checkDocumentation(root) {
  // Only enumerate paths isMaintained can inspect. Temporary evidence elsewhere in
  // the worktree can be much larger than execFileSync's default output buffer.
  const paths = [...roots, 'docs/', 'openspec/', 'packages/', 'examples/', 'content/', '.agents/skills/mosaic-app-development/'];
  const files = [...new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...paths],
    { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\0').filter(Boolean))];
  const issues = [], anchors = new Map();
  let documents = 0, links = 0;
  function anchorIds(path) {
    if (anchors.has(path)) return anchors.get(path);
    const source = readFileSync(path, 'utf8'), ids = new Set(), counts = new Map();
    for (const match of source.matchAll(/\bid=["']([^"']+)["']/g)) ids.add(match[1]);
    for (const match of stripCode(source).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
      const slug = match[1].replace(/<[^>]+>/g, '').replace(/[*`~]/g, '').toLowerCase().replace(/[^\p{L}\p{N}_\-\s]/gu, '').trim().replace(/\s/g, '-');
      const count = counts.get(slug) || 0; counts.set(slug, count + 1); ids.add(slug + (count ? '-' + count : ''));
    }
    anchors.set(path, ids); return ids;
  }
  function check(file, raw, rooted = false) {
    const target = raw.trim().replace(/^<|>$/g, '').split(/\s+["']/)[0];
    if (/^(?:file:|vscode:|\/Users\/|\/home\/|[a-z]:\\)/i.test(target)) { issues.push(`${file}: non-portable local link (${target})`); return; }
    if (!target || /^[a-z][\w+.-]*:/i.test(target) || target.startsWith('/') || /[<>{}$*]/.test(target)) return;
    let name, fragment;
    try {
      const [location, hash] = target.split('#', 2);
      name = decodeURIComponent(location.split('?', 1)[0]);
      fragment = hash === undefined ? undefined : decodeURIComponent(hash);
    } catch { issues.push(`${file}: invalid URL ${target}`); return; }
    const path = name ? resolve(rooted ? root : dirname(resolve(root, file)), name) : resolve(root, file);
    if (path !== root && !path.startsWith(root + '/')) { issues.push(`${file}: link escapes repository (${target})`); return; }
    links++;
    // The frozen history lives in a git submodule (docs/history → mosaic-doc). When the
    // submodule is initialized (or the files are otherwise present) links into it are
    // validated normally. When the directory is absent entirely (fresh clone without
    // --recurse-submodules, public CI runners) the history is optional context, so missing
    // targets there are not broken links.
    const rel = relative(root, path);
    const historyDir = resolve(root, 'docs/history');
    const historyHasContent = existsSync(historyDir) && readdirSync(historyDir).some(f => f !== '.git');
    if ((rel === 'docs/history' || rel.startsWith('docs/history/')) && !historyHasContent) return;
    if (!existsSync(path)) { issues.push(`${file}: missing ${relative(root, path)}`); return; }
    if (fragment && statSync(path).isFile() && ['.md', '.html'].includes(extname(path)) && !anchorIds(path).has(fragment)) issues.push(`${file}: missing anchor ${relative(root, path)}#${fragment}`);
  }
  for (const file of files.filter(isMaintained)) {
    const path = resolve(root, file); if (!existsSync(path)) continue;
    documents++;
    const source = readFileSync(path, 'utf8'), body = stripCode(source);
    for (const match of body.matchAll(/\[[^\]\n]*\]\((<[^>]+>|[^)\n]+)\)/g)) check(file, match[1]);
    for (const match of body.matchAll(/^\s*\[[^\]\n]+\]:\s*(<[^>]+>|\S+)/gm)) check(file, match[1]);
    for (const match of body.matchAll(/<(?:a|img|link|script|source)\b[^>]*?\b(?:href|src)=["']([^"']+)["']/gi)) check(file, match[1].replaceAll('&amp;', '&'));
    for (const match of source.matchAll(/`((?:docs|openspec)\/[^`\n]+)`/g)) {
      if (/\s/.test(match[1])) continue;
      check(file, match[1], true);
    }
  }
  for (const file of files.filter(file => /^openspec\/changes\/[^/]+\/tasks\.md$/.test(file))) {
    if (!existsSync(resolve(root, file))) continue;
    const source = readFileSync(resolve(root, file), 'utf8');
    if (/^\s*-\s*\[\s*x\s*\]/mi.test(source) && !/^\s*-\s*\[\s*\]\s/m.test(source)) issues.push(`${file}: completed change should be synced and archived`);
  }
  return { ok: issues.length === 0, documents, references: links, issues: [...new Set(issues)] };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkDocumentation(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  if (!result.ok) { result.issues.forEach(issue => console.error(issue)); process.exitCode = 1; }
  else { const { issues, ...summary } = result; console.log(JSON.stringify(summary)); }
}
