import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Flat design exploration: a large base below a few smaller modules.
// Product assets and the earlier design studies are not changed.
const dir = dirname(fileURLToPath(import.meta.url));
const current = await readFile(resolve(dir, '../../assets/mosaic-base-mark.svg'), 'utf8');
const purple = current.match(/fill="(#[\dA-Fa-f]{6})"/)[1];
const variants = [
  { id: 'A', name: '三块 · 极简', detail: '底部一块大基座，上方两块模块。', note: '最简洁，保留整体与组件的关系。',
    rects: [[64,64,182,182],[266,64,182,182],[64,266,384,182]] },
  { id: 'B', name: '四块 · 三层', detail: '底层最厚，中间一层，上方两块。', note: '层次最直接，像简化的架构图。',
    rects: [[64,64,182,88],[266,64,182,88],[64,172,384,88],[64,280,384,168]] },
  { id: 'C', name: '五块 · 一次递归', detail: '右上角再按“一大两小”组合一次。', note: '保留向内延伸的含义，细分到此为止。',
    rects: [[64,64,182,182],[266,64,85,182],[363,64,85,85],[363,161,85,85],[64,266,384,182]] },
  { id: 'D', name: '五块 · 逐层组合', detail: '大基座、中层模块、上层小模块。', note: '三层形成阶梯，大小节奏更明显。',
    rects: [[64,64,113,94],[197,64,113,94],[64,178,246,94],[330,178,118,94],[64,292,384,156]] },
];
const mark = (variant, color = purple) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="${color}" role="img" aria-label="Mosaic Base ${variant.name}">${variant.rects.map(([x,y,w,h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Number((Math.min(w,h)*.17).toFixed(2))}"/>`).join('')}</svg>`;
await mkdir(dir, { recursive: true });
for (const variant of variants) {
  variant.svg = mark(variant);
  variant.whiteSvg = mark(variant, '#FFFFFF');
  await writeFile(resolve(dir, `${variant.id}.svg`), variant.svg + '\n');
  await sharp(Buffer.from(variant.svg)).resize(512, 512).png().toFile(resolve(dir, `${variant.id}-512.png`));
}
const cards = variants.map(variant => `<button type="button" class="card" data-id="${variant.id}" aria-pressed="${variant.id === 'C'}" aria-label="查看方案 ${variant.id} ${variant.name}"><span class="card-heading"><b>${variant.id}</b><strong>${variant.name}</strong></span><span class="mark">${variant.svg}</span><span class="description">${variant.detail}</span><span class="note">${variant.note}</span><span class="samples"><span class="lockup"><i>${variant.svg}</i><span>Mosaic Base</span></span><span class="negative">${variant.whiteSvg}</span></span></button>`).join('');
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mosaic Base · 简洁基座与层次对照</title><style>
  *{box-sizing:border-box}:root{color-scheme:light}body{margin:0;background:#f4f4f8;color:#242530;font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}main{width:min(1120px,100%);padding:36px 40px 28px;margin:auto}.eyebrow{font-size:10px;letter-spacing:2px;color:#797b8c;margin:0 0 12px}header{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin-bottom:24px}h1{font-size:28px;font-weight:600;letter-spacing:-.8px;margin:0}.intro{font-size:13px;color:#797b8c;line-height:1.8;margin:12px 0 0}.badge{white-space:nowrap;border:1px solid #dcdbe8;border-radius:30px;padding:8px 12px;font-size:10px;color:#7c759b}.cards{display:grid;grid-template-columns:1fr 1fr;gap:18px}.card{display:block;background:#fff;border:1px solid #e6e6ee;border-radius:15px;text-align:left;padding:21px 24px;color:inherit;font:inherit;cursor:pointer;min-width:0}.card[aria-pressed="true"]{border-color:${purple};box-shadow:0 0 0 1px ${purple}}.card:hover{border-color:${purple}}button:focus-visible,a:focus-visible{outline:3px solid #b9b1ff;outline-offset:4px}.card-heading{display:flex;align-items:center;gap:12px}.card-heading b{font-size:15px;color:${purple}}.card-heading strong{font-weight:500;font-size:13px}.mark{display:block;width:200px;height:200px;margin:10px auto 3px}svg{display:block;width:100%;height:100%}.description,.note{display:block;text-align:center;font-size:11px;line-height:1.8}.description{color:#626373}.note{color:#9593a4;font-size:10px;margin:3px 0 18px}.samples{display:flex;align-items:center;justify-content:space-between;border-top:1px solid #e6e6ee;padding-top:11px}.lockup{display:flex;gap:8px;align-items:center;font-size:14px;font-weight:500;letter-spacing:-.3px}.lockup i{display:block;width:32px;height:32px}.negative{display:block;background:#1b1b24;width:48px;height:48px;padding:5px;border-radius:8px}.board-footer{font-size:11px;color:#797b8c;line-height:1.9;margin:20px 0 6px}.board-footer b{color:#5d548f;font-weight:500}.inspection{margin-top:26px;border-top:1px solid #e2e1eb;padding-top:24px}.inspection-heading{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:16px}.inspection h2{font-size:17px;font-weight:500;letter-spacing:-.3px;margin:0}.download{background:${purple};color:#fff;font-size:11px;text-decoration:none;border-radius:7px;padding:9px 12px;white-space:nowrap}.heroes{display:grid;grid-template-columns:1fr 1fr;gap:18px}.hero{background:#fff;border:1px solid #e6e6ee;border-radius:14px;padding:20px}.hero.dark{background:#1b1b24;border-color:#1b1b24;color:#fff}.hero-label{font-size:10px;color:#9694a6;margin:0}.hero-mark{width:176px;height:176px;margin:8px auto}.hero-wordmark{text-align:center;font-size:22px;letter-spacing:-.7px;font-weight:600;margin:0 0 10px}.sizes{display:flex;align-items:flex-end;justify-content:space-around;gap:12px;background:#fff;padding:22px;border:1px solid #e6e6ee;border-radius:14px;margin-top:18px}.size{display:flex;flex-direction:column;align-items:center;gap:10px;color:#797b8c;font-size:10px}.size i{display:block}footer{font-size:10px;color:#9593a4;line-height:1.8;margin-top:21px}
  @media(max-width:620px){main{padding:24px 18px}header{display:block}h1{font-size:24px}.badge{display:inline-block;margin-top:15px}.cards,.heroes{grid-template-columns:1fr}.card{padding:20px}.mark{width:208px;height:208px}.description{font-size:11px}.inspection h2{font-size:15px}.download{padding:9px}.sizes{gap:9px;padding:19px 14px}}
</style></head><body><main><div id="board"><header><div><p class="eyebrow">MOSAIC BASE / SIMPLE LAYER COMPOSITION</p><h1>大块在下，向上逐级组合</h1><p class="intro">保留平面圆角，只用 3–5 块表达基础层与上层模块。</p></div><span class="badge">四款收敛对照 · 非定稿</span></header><div class="cards">${cards}</div><p class="board-footer"><b>这一轮的取舍：</b>A 最简，B 层次最直接，C 保留一次递归，D 强调由下而上的组合。<br>统一底部大块、纯色紫色和圆角，不继续增加细分层数。</p></div><section class="inspection" aria-labelledby="selected-title"><div class="inspection-heading"><h2 id="selected-title">C · 五块 · 一次递归</h2><a id="download" class="download" href="#" download="Mosaic-C.svg">下载当前 SVG</a></div><div class="heroes"><div class="hero"><p class="hero-label">浅色</p><div class="hero-mark" id="hero-light"></div><p class="hero-wordmark">Mosaic Base</p></div><div class="hero dark"><p class="hero-label">深色</p><div class="hero-mark" id="hero-dark"></div><p class="hero-wordmark">Mosaic Base</p></div></div><div class="sizes" id="sizes"></div></section><footer>设计探索 · 产品中的 Logo 尚未替换 · 点击方案可比较实际尺寸并下载 SVG。</footer></main><script>
const variants = ${JSON.stringify(variants)};
let activeUrl;
function select(id) {
  const variant = variants.find(item => item.id === id);
  document.querySelectorAll('.card').forEach(card => card.setAttribute('aria-pressed', String(card.dataset.id === id)));
  document.querySelector('#selected-title').textContent = id + ' · ' + variant.name;
  document.querySelector('#hero-light').innerHTML = variant.svg;
  document.querySelector('#hero-dark').innerHTML = variant.svg;
  document.querySelector('#sizes').innerHTML = [16,24,32,48,64].map(size => '<span class="size"><i style="width:' + size + 'px;height:' + size + 'px">' + variant.svg + '</i><span>' + size + 'px</span></span>').join('');
  if (activeUrl) URL.revokeObjectURL(activeUrl);
  activeUrl = URL.createObjectURL(new Blob([variant.svg], { type: 'image/svg+xml' }));
  const download = document.querySelector('#download');
  download.href = activeUrl;
  download.download = 'Mosaic-base-layer-' + id + '.svg';
}
document.querySelectorAll('.card').forEach(card => card.addEventListener('click', () => select(card.dataset.id)));
select('C');
</script></body></html>`;
await writeFile(resolve(dir, 'index.html'), page + '\n');
console.log('Generated four simpler bottom-base compositions (3–5 modules); production assets unchanged.');
