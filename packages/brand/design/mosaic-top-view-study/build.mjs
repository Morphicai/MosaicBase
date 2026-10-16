import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Design exploration only. Does not write production assets or change BRAND_MARK.
const dir = dirname(fileURLToPath(import.meta.url));
const current = await readFile(resolve(dir, '../../assets/mosaic-base-mark.svg'), 'utf8');
const purple = current.match(/fill="(#[\dA-Fa-f]{6})"/)[1];
// Keep the top-view layout; narrow the main seams from 38.4 to 20 units,
// double the large corner radius, and subdivide the lower-right module 2 × 2.
const geometry = '<rect x="64" y="64" width="182" height="384" rx="32"/>'
  + '<rect x="266" y="64" width="182" height="182" rx="32"/>'
  + '<rect x="266" y="266" width="85" height="85" rx="14"/>'
  + '<rect x="363" y="266" width="85" height="85" rx="14"/>'
  + '<rect x="266" y="363" width="85" height="85" rx="14"/>'
  + '<rect x="363" y="363" width="85" height="85" rx="14"/>';
const mark = (color = purple, label = 'Mosaic Base 俯视概念稿') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="${color}" role="img" aria-label="${label}">${geometry}</svg>`;
const svg = mark();
// The first concept is retained here only for the visual before/after comparison.
const previousInline = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="${purple}" role="img" aria-label="第一版俯视概念稿"><rect x="64" y="64" width="172.8" height="384" rx="16"/><rect x="275.2" y="64" width="172.8" height="172.8" rx="16"/><rect x="275.2" y="275.2" width="172.8" height="172.8" rx="16"/></svg>`;
const samples = [16, 24, 32, 48, 64].map(size =>
  `<div class="size"><span style="width:${size}px;height:${size}px">${svg}</span><small>${size}px</small></div>`).join('');

await mkdir(dir, { recursive: true });
await writeFile(resolve(dir, 'mark.svg'), svg + '\n');
await writeFile(resolve(dir, 'mark-black.svg'), mark('#111319') + '\n');
await writeFile(resolve(dir, 'mark-white.svg'), mark('#FFFFFF') + '\n');
await sharp(Buffer.from(svg)).resize(512, 512).png().toFile(resolve(dir, 'mark-512.png'));

const page = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Mosaic Base · 俯视 Logo 概念稿</title>
  <style>
    *{box-sizing:border-box}
    :root{color-scheme:light;--purple:${purple};--ink:#20212a;--muted:#737584;--line:#e7e7ec}
    body{margin:0;background:#f4f4f7;color:var(--ink);font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
    main{width:min(1280px,100%);padding:44px 48px 28px;margin:auto}
    header{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin-bottom:28px}
    .eyebrow{margin:0 0 13px;font-size:11px;letter-spacing:2px;color:var(--muted);font-weight:600}
    h1{margin:0;font-size:30px;letter-spacing:-1px;font-weight:600}
    .intro{margin:12px 0 0;font-size:14px;color:#6b6d7a;line-height:1.8}
    .badge{white-space:nowrap;font-size:11px;border:1px solid #dcdce7;border-radius:30px;padding:8px 13px;color:#6c668e;margin-top:2px}
    .heroes{display:grid;grid-template-columns:1fr 1fr;gap:20px}
    .panel{border:1px solid var(--line);background:#fff;border-radius:18px;overflow:hidden;min-width:0}
    .hero{padding:23px 27px;min-height:371px}
    .dark{background:#1b1b24;color:#fff;border-color:#1b1b24}
    .label{margin:0;font-size:11px;letter-spacing:.4px;color:var(--muted)}
    .dark .label{color:#a5a5b6}
    .hero-content{display:flex;flex-direction:column;align-items:center;padding:20px 0 17px}
    .hero-mark{width:224px;height:224px}
    svg{display:block;width:100%;height:100%}
    .wordmark{font-size:27px;font-weight:600;letter-spacing:-1px;margin-top:4px;line-height:1.4}
    .caption{font-size:11px;color:#8c8c9c;text-align:center;margin:8px 0 0;letter-spacing:1px}
    .details{display:grid;grid-template-columns:1.2fr 1.1fr .8fr;gap:20px;margin-top:20px}
    .detail{padding:22px 24px;min-height:209px}
    h2{font-size:12px;font-weight:500;margin:0;color:#737584}
    .comparison{display:flex;align-items:center;justify-content:center;gap:22px;margin:14px 0 9px}
    .comparison figure{margin:0;text-align:center}
    .comparison .icon{display:block;width:78px;height:78px}
    figcaption{font-size:10px;color:#8c8c9c;margin-top:7px}
    .arrow{color:#b8b7c6;font-size:22px;margin-top:-14px}
    .note{font-size:11px;color:#7c7c8b;line-height:1.6;margin:10px 0 0}
    .sizes{display:flex;justify-content:space-between;align-items:flex-end;gap:13px;min-height:112px;padding:14px 0 0}
    .size{display:flex;flex-direction:column;align-items:center;gap:12px}
    .size span{display:block;flex-shrink:0}
    small{font-size:10px;color:#8c8c9c}
    .monos{display:flex;align-items:center;justify-content:center;gap:16px;margin-top:24px}
    .mono{display:block;width:68px;height:68px;padding:8px;border-radius:12px;background:#f4f4f7}
    .mono.negative{background:#1b1b24}
    footer{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-top:23px;color:#898996;font-size:11px;line-height:1.8}
    .swatch{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--purple);margin-right:6px}
    @media(max-width:900px){main{padding:28px 24px}.details{grid-template-columns:1fr 1fr}.detail:last-child{grid-column:1/-1;min-height:150px}.monos{margin-top:12px}h1{font-size:26px}}
    @media(max-width:580px){main{padding:24px 18px}header{display:block}.badge{display:inline-block;margin-top:18px}.heroes,.details{grid-template-columns:1fr}.hero{min-height:350px}.detail:last-child{grid-column:auto}.detail{min-height:190px}.hero-mark{width:208px;height:208px}footer{display:block}footer span{display:block;margin-bottom:4px}}
  </style>
</head>
<body><main>
  <header>
    <div><p class="eyebrow">MOSAIC BASE / IDENTITY STUDY 02</p><h1>更圆润，更紧凑</h1><p class="intro">保留俯视构图，右下模块由四个更小的方块拼合。</p></div>
    <span class="badge">第二版概念稿 · 待评审</span>
  </header>
  <div class="heroes">
    <section class="panel hero"><p class="label">01 / 浅色背景</p><div class="hero-content"><div class="hero-mark">${svg}</div><div class="wordmark">Mosaic Base</div><p class="caption">长模块 · 方模块 · 四块细分模块</p></div></section>
    <section class="panel hero dark"><p class="label">02 / 深色背景</p><div class="hero-content"><div class="hero-mark">${svg}</div><div class="wordmark">Mosaic Base</div><p class="caption">同一轮廓 · 同一主色</p></div></section>
  </div>
  <div class="details">
    <section class="panel detail"><h2>前后对照 / 俯视构图</h2><div class="comparison"><figure><span class="icon">${previousInline}</span><figcaption>第一版</figcaption></figure><span class="arrow" aria-hidden="true">→</span><figure><span class="icon">${svg}</span><figcaption>第二版</figcaption></figure></div><p class="note">圆角加大，主间距收窄约一半。</p></section>
    <section class="panel detail"><h2>实际尺寸 / SVG</h2><div class="sizes">${samples}</div><p class="note">右下四块的细节在 32px 及以上更清楚。</p></section>
    <section class="panel detail"><h2>单色 / 反白</h2><div class="monos"><span class="mono">${mark('#111319')}</span><span class="mono negative">${mark('#FFFFFF')}</span></div><p class="note">用大小模块表达组件层级。</p></section>
  </div>
  <footer><span><i class="swatch"></i>${purple} &nbsp; / &nbsp; 沿用现有品牌紫色</span><span>设计探索 · 尚未替换产品中的 Logo</span></footer>
</main></body>
</html>`;
await writeFile(resolve(dir, 'index.html'), page + '\n');
console.log('Generated the rounded, tighter top-view revision with a subdivided lower-right module; production assets unchanged.');
