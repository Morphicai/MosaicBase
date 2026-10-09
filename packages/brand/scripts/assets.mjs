import { mkdir, writeFile, copyFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import sharp from 'sharp';
import brand from '../dist/index.js';

const { BRAND_NAME, BRAND_MARK } = brand;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const assets = resolve(root, 'packages/brand/assets');
const portal = resolve(root, 'packages/optimus-next/public');
const oldAdmin = resolve(root, 'packages/optimus-ui/public');
const newAdmin = resolve(root, 'packages/mosaic-admin/public');
await mkdir(assets, { recursive: true });

const paths = BRAND_MARK.paths.map(d => `<path d="${d}"/>`).join('\n');
const mark = (color, geometry = paths) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${BRAND_MARK.viewBox}" fill="${color}" role="img" aria-label="${BRAND_NAME}">\n${geometry}\n</svg>\n`;
const svg = mark(BRAND_MARK.primary);
const smallSvg = mark(BRAND_MARK.primary, BRAND_MARK.smallPaths.map(d => `<path d="${d}"/>`).join('\n'));
await writeFile(resolve(assets, BRAND_MARK.asset), svg);
await writeFile(resolve(assets, BRAND_MARK.smallAsset), smallSvg);
await writeFile(resolve(assets, 'mosaic-base-mark-black.svg'), mark('#000000'));
await writeFile(resolve(assets, 'mosaic-base-mark-white.svg'), mark('#FFFFFF'));

for (const size of [16, 24, 32, 40, 48, 64, 128, 180, 192, 256, 512]) {
  const sizedSvg = (size <= 24 ? smallSvg : svg).replace('<svg ', `<svg width="${size}" height="${size}" `);
  await sharp(Buffer.from(sizedSvg)).png().toFile(resolve(assets, `mosaic-base-${size}.png`));
}

// The mark is vector geometry; editable lettering uses the application's system font stack.
const wordmark = color => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 310 80" role="img" aria-label="${BRAND_NAME}"><g transform="translate(0 8) scale(0.125)" fill="${BRAND_MARK.primary}">${paths}</g><text x="76" y="52" fill="${color}" font-family="Inter,ui-sans-serif,system-ui,sans-serif" font-size="34" font-weight="600" letter-spacing="-1">${BRAND_NAME}</text></svg>\n`;
await writeFile(resolve(assets, 'mosaic-base-wordmark.svg'), wordmark('#171C2B'));
await writeFile(resolve(assets, 'mosaic-base-wordmark-dark.svg'), wordmark('#FFFFFF'));

// Render each ICO entry directly at its target size from the same geometry.
const iconSizes = [16, 32, 48];
const pngs = await Promise.all(iconSizes.map(size => readFile(resolve(assets, `mosaic-base-${size}.png`))));
const header = Buffer.alloc(6 + 16 * iconSizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(iconSizes.length, 4);
let offset = header.length;
pngs.forEach((png, i) => {
  const entry = 6 + 16 * i;
  header[entry] = iconSizes[i];
  header[entry + 1] = iconSizes[i];
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(png.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += png.length;
});
await writeFile(resolve(assets, 'mosaic-base.ico'), Buffer.concat([header, ...pngs]));

for (const target of [portal, oldAdmin, newAdmin]) {
  await mkdir(target, { recursive: true });
  await writeFile(resolve(target, 'logo.svg'), svg);
  await writeFile(resolve(target, 'favicon.svg'), smallSvg);
  await copyFile(resolve(assets, 'mosaic-base-256.png'), resolve(target, 'logo.png'));
  for (const size of [32, 64, 128, 256, 512]) {
    await copyFile(resolve(assets, `mosaic-base-${size}.png`), resolve(target, `logo-${size}.png`));
  }
  for (const [source, destination] of [
    ['mosaic-base-32.png', 'favicon.png'],
    ['mosaic-base.ico', 'favicon.ico'],
    ['mosaic-base-180.png', 'apple-touch-icon.png'],
    ['mosaic-base-192.png', 'icon-192.png'],
    ['mosaic-base-512.png', 'icon-512.png'],
  ]) await copyFile(resolve(assets, source), resolve(target, destination));
}
await copyFile(resolve(assets, 'mosaic-base-192.png'), resolve(oldAdmin, 'logo192.png'));
await copyFile(resolve(assets, 'mosaic-base-512.png'), resolve(oldAdmin, 'logo512.png'));
const manifestPath = resolve(oldAdmin, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
manifest.theme_color = BRAND_MARK.primary;
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log('Generated Mosaic Base three-module / two-layer SVG, PNG and ICO assets; synced Portal and Admin.');
