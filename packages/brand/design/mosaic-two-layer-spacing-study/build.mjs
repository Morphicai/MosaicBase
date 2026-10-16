import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
// Historical study: retain its own B2 geometry when the production mark changes.
const snapshot = await readFile(resolve(dir, 'B2.svg'), 'utf8');
const BRAND_MARK = {
  primary: snapshot.match(/fill="([^"]+)"/)[1],
  viewBox: snapshot.match(/viewBox="([^"]+)"/)[1],
  paths: [...snapshot.matchAll(/<path d="([^"]+)"/g)].map(match => match[1]),
};
const rows = [
  { id: 'A', name: '紧凑间距', moduleGap: 0.16, layerGap: 30 },
  { id: 'B', name: '标准间距', moduleGap: 0.20, layerGap: 38 },
  { id: 'C', name: '宽松间距', moduleGap: 0.28, layerGap: 50 },
];
const columns = [
  { id: '1', name: '细底板', thickness: 36 },
  { id: '2', name: '标准底板', thickness: 46 },
  { id: '3', name: '厚底板', thickness: 56 },
];
const rounded = (points, radii) => points.map((p, i) => {
  const a = points[(i + points.length - 1) % points.length];
  const b = points[(i + 1) % points.length];
  const radius = Array.isArray(radii) ? radii[i] : radii;
  const point = neighbor => {
    const length = Math.hypot(neighbor[0] - p[0], neighbor[1] - p[1]);
    return p.map((value, j) => Number((value + (neighbor[j] - value) * radius / length).toFixed(2)));
  };
  return (i ? 'L' : 'M') + point(a).join(' ') + ' Q' + p.join(' ') + ' ' + point(b).join(' ');
}).join(' ') + ' Z';
const project = (u, v) => [Number((256 + 112 * (u - v)).toFixed(2)), Number((74 + 68 * (u + v)).toFixed(2))];
const variants = [];
await mkdir(dir, { recursive: true });
for (const row of rows) for (const column of columns) {
  const id = row.id + column.id;
  const low = 1 - row.moduleGap / 2;
  const high = 1 + row.moduleGap / 2;
  const upper = 210 + row.layerGap;
  const lower = upper + column.thickness;
  const paths = id === 'B2' ? [...BRAND_MARK.paths] : [
    rounded([project(0, 0), project(low, 0), project(low, 2), project(0, 2)], [15, 8, 10, 15]),
    rounded([project(high, 0), project(2, 0), project(2, low), project(high, low)], 12),
    rounded([project(high, high), project(2, high), project(2, 2), project(high, 2)], 12),
    rounded([[32, upper], [256, upper + 136], [480, upper], [480, lower], [256, lower + 136], [32, lower]], [13, 18, 13, 13, 20, 13]),
  ];
  const label = row.name + ' · ' + column.name;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + BRAND_MARK.viewBox + '" fill="' + BRAND_MARK.primary + '" role="img" aria-label="' + id + ' Mosaic Base">' + paths.map(d => '<path d="' + d + '"/>').join('') + '</svg>';
  variants.push({ id, label, moduleGap: row.moduleGap, layerGap: row.layerGap, thickness: column.thickness, baseline: id === 'B2', svg });
  await writeFile(resolve(dir, id + '.svg'), svg + '\n');
}
const cards = variants.map(v => '<button type="button" class="card" data-id="' + v.id + '" aria-pressed="' + v.baseline + '" aria-label="查看 ' + v.id + ' ' + v.label + '"><span class="card-title"><strong>' + v.id + '</strong><span>' + v.label + '</span>' + (v.baseline ? '<em>当前</em>' : '') + '</span><span class="large">' + v.svg + '</span><span class="samples"><span class="mini">' + v.svg + '<span>Mosaic Base</span></span><span class="dark-sample">' + v.svg + '</span></span></button>').join('\n');
const template = await readFile(resolve(dir, 'template.html'), 'utf8');
const page = template.replace('<!-- CARDS -->', cards).replace('/* VARIANTS */ {}', JSON.stringify(Object.fromEntries(variants.map(v => [v.id, v]))));
await writeFile(resolve(dir, 'index.html'), page);
await writeFile(resolve(dir, 'variants.json'), JSON.stringify({ color: BRAND_MARK.primary, viewBox: BRAND_MARK.viewBox, baseline: 'B2', variants }, null, 2) + '\n');
console.log('Generated nine historical two-layer variants from the preserved B2 snapshot.');
