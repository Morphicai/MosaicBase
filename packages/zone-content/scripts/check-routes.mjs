import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const output = resolve(import.meta.dirname, '..', process.env.MOSAIC_ZONE_CONTENT_OUTPUT_DIR || '.next');
const routes = new Set(Object.values(JSON.parse(await readFile(resolve(output, 'app-path-routes-manifest.json'), 'utf8'))));
const expected = [
  '/api/health',
  '/blog', '/blog/[entry]', '/blog/sitemap.xml', '/blog-render',
  '/news', '/news/[entry]', '/announcements', '/announcements/[entry]',
  '/article', '/article/[categoryId]', '/article/content/[entry]',
  '/[locale]/blog', '/[locale]/blog/[entry]', '/[locale]/preview/[id]',
];
for (const route of expected) assert(routes.delete(route), 'Missing expected Blog route: ' + route);
routes.delete('/_not-found');
routes.delete('/_global-error');
assert.equal(routes.size, 0, 'Unexpected Content routes: ' + [...routes].join(', '));
console.log('Verified Content production routes: ' + expected.join(', '));
