import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Isolated design exploration; never writes production brand assets.
const dir = dirname(fileURLToPath(import.meta.url));
const productionMark = await readFile(resolve(dir, '../../assets/mosaic-base-mark.svg'), 'utf8');
const purple = productionMark.match(/fill="(#[\dA-Fa-f]{6})"/)[1];

// A long module + a medium module + a square that repeats the same rule.
// Recursion always occupies a square, so each generation is a true scaled copy.
// The function is also embedded in the offline preview for interactive comparison.
function drawMark({ ratio = 0.5, turn = 0, depth = 2, rotation = 0, color = '#7973E8' } = {}) {
  const number = value => Number(value.toFixed(4));
  const rect = (x, y, width, height) => `<rect x="${number(x)}" y="${number(y)}" width="${number(width)}" height="${number(height)}" rx="${number(Math.min(width, height) * 0.17)}"/>`;
  const split = (side, remaining) => {
    const gap = side * 0.046875;
    const large = (side - gap) * ratio;
    const small = side - gap - large;
    const offset = large + gap;
    const nested = remaining > 1
      ? `<g transform="translate(${number(offset)} ${number(offset)}) rotate(${turn} ${number(small / 2)} ${number(small / 2)})">${split(small, remaining - 1)}</g>`
      : rect(offset, offset, small, small);
    return rect(0, 0, large, side) + rect(offset, 0, small, large) + nested;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="${color}" role="img" aria-label="Mosaic Base 递归组合概念稿"><g transform="translate(64 64) rotate(${rotation} 192 192)">${split(384, depth)}</g></svg>`;
}

const families = [
  { id: 'A', name: '同向延续', turn: 0, note: '每层保持相同方向，结构最直接。' },
  { id: 'B', name: '顺时针回旋', turn: 90, note: '每层顺时针转 90°，向内延续。' },
  { id: 'C', name: '逆时针回旋', turn: 270, note: '每层逆时针转 90°，改变视觉流向。' },
  { id: 'D', name: '交替折返', turn: 180, note: '每层转 180°，让大小模块彼此呼应。' },
];
const proportions = [
  { id: '1', ratio: 0.44, name: '细分区域更大' },
  { id: '2', ratio: 0.50, name: '均衡比例' },
  { id: '3', ratio: 0.56, name: '主模块更大' },
];
const variants = families.flatMap(family => proportions.map(proportion => ({
  ...family, ...proportion, id: family.id + proportion.id,
  familyName: family.name, proportionName: proportion.name,
  name: `${family.name} · ${proportion.name}`,
})));

await mkdir(dir, { recursive: true });
for (const variant of variants) {
  const svg = drawMark({ ...variant, color: purple });
  await writeFile(resolve(dir, `${variant.id}.svg`), svg + '\n');
  await sharp(Buffer.from(svg)).resize(512, 512).png().toFile(resolve(dir, `${variant.id}-512.png`));
}
await writeFile(resolve(dir, 'variants.json'), JSON.stringify({ color: purple, defaultDepth: 2, variants }, null, 2) + '\n');

const rows = families.map(family => `<section class="family" aria-labelledby="family-${family.id}">
  <div class="family-heading"><h2 id="family-${family.id}"><b>${family.id}</b>${family.name}</h2><p>${family.note}</p></div>
  <div class="cards">${variants.filter(v => v.id.startsWith(family.id)).map(v => `<button type="button" class="card" data-id="${v.id}" aria-pressed="${v.id === 'B2'}" aria-label="查看 ${v.id} ${v.name}">
    <span class="card-head"><strong>${v.id}</strong><span>${v.proportionName}</span></span>
    <span class="card-mark">${drawMark({ ...v, color: purple })}</span>
    <span class="card-foot"><span class="sample-lockup"><span class="mini">${drawMark({ ...v, color: purple })}</span><span>Mosaic Base</span></span><span class="dark-mini">${drawMark({ ...v, color: purple })}</span></span>
  </button>`).join('')}</div>
</section>`).join('');

const page = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mosaic Base · 递归组合与方向对照</title>
<style>
  *{box-sizing:border-box}button,a,input{font:inherit}button{cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #a8a1ff;outline-offset:4px}
  :root{color-scheme:light;--purple:${purple};--ink:#242530;--muted:#797b8c;--surface:#fff;--line:#e6e6ee;--page:#f4f4f8}
  body{margin:0;background:var(--page);color:var(--ink);font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
  main{width:min(1280px,100%);margin:auto;padding:38px 44px 30px}header{display:flex;justify-content:space-between;gap:20px;align-items:flex-start}
  .eyebrow{margin:0 0 12px;font-size:10px;letter-spacing:2px;color:var(--muted);font-weight:600}h1{margin:0;font-size:29px;font-weight:600;letter-spacing:-.8px}
  .intro{font-size:13px;color:var(--muted);margin:12px 0 0;line-height:1.8}.badge{border:1px solid #dcdbe8;color:#7c759b;font-size:11px;padding:8px 12px;border-radius:30px;white-space:nowrap}
  .toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:23px 0 22px;padding:13px 16px;border:1px solid var(--line);background:var(--surface);border-radius:12px;flex-wrap:wrap}
  .tool-group{display:flex;align-items:center;gap:10px}.tool-label{font-size:11px;color:var(--muted)}.segmented{display:flex;gap:3px}.segmented button{border:0;background:transparent;color:var(--muted);font-size:11px;padding:6px 10px;border-radius:6px;white-space:nowrap}.segmented button[aria-pressed="true"]{background:#eeecff;color:#6259ce;font-weight:600}
  .family{margin:0 0 17px}.family-heading{display:flex;gap:16px;align-items:baseline;margin:0 0 9px}.family-heading h2{margin:0;font-size:12px;font-weight:500}.family-heading b{color:var(--purple);margin-right:9px;font-weight:600}.family-heading p{font-size:10px;color:var(--muted);margin:0}
  .cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.card{display:block;appearance:none;border:1px solid var(--line);border-radius:13px;background:var(--surface);color:var(--ink);padding:13px 16px;text-align:left;min-width:0;transition:border-color .15s,box-shadow .15s}.card:hover{border-color:#b6b0ec}.card[aria-pressed="true"]{border-color:var(--purple);box-shadow:0 0 0 1px var(--purple)}
  .card-head{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:10px;color:var(--muted)}.card-head strong{font-size:13px;color:var(--ink);font-weight:600}.card-mark{display:block;width:132px;height:132px;margin:3px auto 1px}svg{display:block;width:100%;height:100%}
  .card-foot{display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding-top:8px;gap:10px}.sample-lockup{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:500;letter-spacing:-.3px}.mini{display:block;width:24px;height:24px;flex-shrink:0}.dark-mini{display:block;width:36px;height:36px;padding:3px;border-radius:7px;background:#1b1b24}
  .board-note{display:flex;justify-content:space-between;gap:16px;color:var(--muted);font-size:10px;line-height:1.8;padding:2px 0 15px}.board-note strong{font-weight:500;color:var(--ink)}
  .inspection{border-top:1px solid var(--line);padding-top:26px;margin-top:10px}.inspection-heading{display:flex;justify-content:space-between;align-items:center;gap:18px;margin-bottom:17px}.inspection h2{font-size:18px;letter-spacing:-.4px;margin:0;font-weight:600}.inspection-heading p{font-size:12px;color:var(--muted);margin:8px 0 0}.download{display:inline-block;background:var(--purple);border:0;color:white;text-decoration:none;padding:10px 14px;border-radius:8px;font-size:11px;white-space:nowrap}
  .heroes{display:grid;grid-template-columns:1fr 1fr;gap:16px}.hero{background:var(--surface);padding:21px 24px;border:1px solid var(--line);border-radius:14px}.hero.dark{background:#1b1b24;color:#fff;border-color:#1b1b24}.hero-label{color:#8c8b9c;font-size:10px;margin:0}.hero-mark{width:200px;height:200px;margin:14px auto 4px}.hero-wordmark{font-size:24px;letter-spacing:-.8px;text-align:center;margin:0 0 12px;font-weight:600}
  .size-panel{margin-top:16px;padding:21px 24px;border-radius:14px;background:var(--surface);border:1px solid var(--line)}.sizes{display:flex;align-items:flex-end;justify-content:space-around;gap:16px;margin:16px 0 6px}.size{display:flex;align-items:center;flex-direction:column;gap:10px;font-size:10px;color:var(--muted)}.size-icon{display:block}.sizes-note{margin:19px 0 0;font-size:11px;color:var(--muted);line-height:1.7}
  .principle{font-size:12px;line-height:1.9;color:var(--muted);padding:21px 0 8px;margin:0}.principle strong{color:var(--ink);font-weight:500}footer{font-size:10px;color:var(--muted);padding-top:18px}
  .theme-dark{--ink:#f0eff6;--muted:#a9a7bc;--surface:#23232f;--line:#3b3a4e;--page:#17171f}.theme-dark .segmented button[aria-pressed="true"]{background:#3d365d;color:#d2cbff}
  @media(max-width:900px){main{padding:28px 24px}.card{padding:12px}.card-mark{width:116px;height:116px}.sample-lockup{font-size:10px}.dark-mini{width:30px;height:30px}.family-heading p{font-size:9px}}
  @media(max-width:620px){main{padding:24px 16px}header{display:block}.badge{display:inline-block;margin-top:14px}h1{font-size:25px}.toolbar{padding:12px;gap:13px}.tool-group{gap:8px}.segmented button{padding:6px 8px}.cards{grid-template-columns:1fr}.card-mark{width:168px;height:168px}.card{padding:16px 20px}.card-head{font-size:12px}.sample-lockup{font-size:13px}.dark-mini{width:38px;height:38px}.family{margin-bottom:24px}.family-heading{display:block}.family-heading p{font-size:10px;margin:7px 0 0}.heroes{grid-template-columns:1fr}.hero-mark{width:208px;height:208px}.board-note{display:block}.board-note span{display:block;margin-bottom:5px}.inspection-heading{align-items:flex-start}.inspection h2{font-size:16px}.download{padding:9px 10px}.sizes{gap:9px}}
</style></head>
<body><main>
  <div id="comparison-board">
    <header><div><p class="eyebrow">MOSAIC BASE / RECURSIVE COMPOSITION STUDY 03</p><h1>让最后一块，再次成为整体</h1><p class="intro">四种递归走向 × 三种大小比例。每个最小模块，都能继续按“一大两小”细分。</p></div><span class="badge">12 款构图探索 · 非定稿</span></header>
    <div class="toolbar" aria-label="构图对照设置">
      <div class="tool-group"><span class="tool-label">递归层数</span><div class="segmented" data-control="depth" role="group" aria-label="递归层数"><button type="button" data-value="1" aria-pressed="false">1 层</button><button type="button" data-value="2" aria-pressed="true">2 层</button><button type="button" data-value="3" aria-pressed="false">3 层</button></div></div>
      <div class="tool-group"><span class="tool-label">整体朝向</span><div class="segmented" data-control="rotation" role="group" aria-label="整体朝向">${[0,90,180,270].map(angle => `<button type="button" data-value="${angle}" aria-pressed="${angle === 0}">${angle}°</button>`).join('')}</div></div>
      <div class="tool-group"><span class="tool-label">背景</span><div class="segmented" data-control="theme" role="group" aria-label="背景"><button type="button" data-value="light" aria-pressed="true">浅色</button><button type="button" data-value="dark" aria-pressed="false">深色</button></div></div>
    </div>
    ${rows}
    <div class="board-note"><span><strong>比较重点：</strong>整体轮廓、大小节奏、递归关系与缩小后的辨识度。</span><span>${purple} · 同一圆角规则与相对间距</span></div>
  </div>
  <section class="inspection" aria-labelledby="selected-title">
    <div class="inspection-heading"><div><h2 id="selected-title">B2 · 顺时针回旋 · 均衡比例</h2><p id="selected-description" aria-live="polite">点击任意方案，查看浅深色和实际尺寸。</p></div><a id="download" class="download" href="#" download="Mosaic-B2.svg">下载当前 SVG</a></div>
    <div class="heroes"><div class="hero"><p class="hero-label">浅色 / 当前选择</p><div class="hero-mark" id="hero-light"></div><p class="hero-wordmark">Mosaic Base</p></div><div class="hero dark"><p class="hero-label">深色 / 当前选择</p><div class="hero-mark" id="hero-dark"></div><p class="hero-wordmark">Mosaic Base</p></div></div>
    <div class="size-panel"><p class="hero-label">实际尺寸 / 同一几何</p><div class="sizes" id="sizes"></div><p class="sizes-note">递归层数越多，最深一层在小尺寸下越难辨认；切换 1–3 层可比较简洁与细节之间的取舍。</p></div>
    <p class="principle"><strong>循环来自同一条组合规则：</strong>把最后一个方块重新拆成“一大两小”，重复后就能持续向内延伸。逐层转向会形成回旋感。</p>
  </section>
  <footer>独立设计探索 · 产品中的 Logo 尚未替换 · SVG 下载包含当前选择的朝向与层数。</footer>
</main>
<script>
  const variants = ${JSON.stringify(variants)};
  const drawMark = ${drawMark.toString()};
  const purple = ${JSON.stringify(purple)};
  const state = { id: 'B2', depth: 2, rotation: 0, theme: 'light' };
  let downloadUrl;
  function render() {
    document.body.classList.toggle('theme-dark', state.theme === 'dark');
    document.querySelectorAll('[data-control]').forEach(group => {
      group.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(String(state[group.dataset.control]) === button.dataset.value)));
    });
    document.querySelectorAll('.card').forEach(card => {
      const variant = variants.find(item => item.id === card.dataset.id);
      const svg = drawMark({ ...variant, ...state, color: purple });
      card.setAttribute('aria-pressed', String(state.id === variant.id));
      card.querySelector('.card-mark').innerHTML = svg;
      card.querySelector('.mini').innerHTML = svg;
      card.querySelector('.dark-mini').innerHTML = svg;
    });
    const variant = variants.find(item => item.id === state.id);
    const svg = drawMark({ ...variant, ...state, color: purple });
    document.querySelector('#selected-title').textContent = variant.id + ' · ' + variant.name;
    document.querySelector('#selected-description').textContent = state.depth + ' 层递归 · 整体 ' + state.rotation + '° · ' + (state.depth * 2 + 1) + ' 个可见模块';
    document.querySelector('#hero-light').innerHTML = svg;
    document.querySelector('#hero-dark').innerHTML = svg;
    document.querySelector('#sizes').innerHTML = [16,24,32,48,64].map(size => '<span class="size"><span class="size-icon" style="width:' + size + 'px;height:' + size + 'px">' + svg + '</span><span>' + size + 'px</span></span>').join('');
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = URL.createObjectURL(new Blob([svg + '\\n'], { type: 'image/svg+xml' }));
    const download = document.querySelector('#download');
    download.href = downloadUrl;
    download.download = 'Mosaic-' + state.id + '-depth' + state.depth + '-' + state.rotation + 'deg.svg';
  }
  document.querySelectorAll('.card').forEach(card => card.addEventListener('click', () => { state.id = card.dataset.id; render(); }));
  document.querySelectorAll('[data-control]').forEach(group => group.addEventListener('click', event => {
    const button = event.target.closest('button[data-value]');
    if (!button) return;
    state[group.dataset.control] = group.dataset.control === 'theme' ? button.dataset.value : Number(button.dataset.value);
    render();
  }));
  render();
</script>
</body></html>`;
await writeFile(resolve(dir, 'index.html'), page + '\n');

const picks = [
  { id: 'A2', depth: 2, rotation: 0, title: '同向重复', note: '内外关系最容易直接看懂。' },
  { id: 'B2', depth: 2, rotation: 270, title: '回旋 · 均衡', note: '长模块落在底部，内部顺时针延续。' },
  { id: 'B1', depth: 3, rotation: 270, title: '回旋 · 继续细分', note: '递归区域更大，展示第三次相同组合。' },
];
const pickCards = picks.map(pick => {
  const variant = variants.find(item => item.id === pick.id);
  const svg = drawMark({ ...variant, ...pick, color: purple });
  return `<article class="pick"><div class="pick-heading"><b>${pick.id}</b><span>${pick.title}</span></div><div class="pick-mark">${svg}</div><div class="pick-wordmark">Mosaic Base</div><p class="pick-note">${pick.note}</p><div class="pick-sizes">${[24,32,48].map(size => `<span><i style="width:${size}px;height:${size}px">${svg}</i><small>${size}px</small></span>`).join('')}<span class="pick-negative">${drawMark({ ...variant, ...pick, color: '#FFFFFF' })}</span></div></article>`;
}).join('');
const balanced = variants.find(variant => variant.id === 'B2');
const orientationLabels = ['长模块在左', '长模块在上', '长模块在右', '长模块在下'];
const directionCards = [0,90,180,270].map((rotation, index) => `<div class="direction"><div>${drawMark({ ...balanced, rotation, color: purple })}</div><p>${rotation}° · ${orientationLabels[index]}</p></div>`).join('');
const depthCards = [1,2,3].map(depth => `<div class="generation"><div>${drawMark({ ...balanced, depth, rotation: 270, color: purple })}</div><p>${depth === 1 ? '一大两小' : depth === 2 ? '最后一块，再次一大两小' : '同一条规则，继续向内'}</p></div>`).join('<span class="generation-arrow" aria-hidden="true">→</span>');
const shortlist = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mosaic Base · 朝向与递归精修对照</title><style>
  *{box-sizing:border-box}body{margin:0;background:#f4f4f8;color:#242530;font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}main{max-width:1280px;margin:auto;padding:38px 44px 26px}.eyebrow{font-size:10px;letter-spacing:2px;color:#797b8c;margin:0 0 12px}h1{font-size:29px;letter-spacing:-.8px;font-weight:600;margin:0}.intro{font-size:13px;line-height:1.8;color:#797b8c;margin:12px 0 25px}.picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.pick{border:1px solid #e6e6ee;border-radius:14px;background:#fff;padding:19px 22px;min-width:0}.pick:nth-child(2){border-color:${purple}}.pick-heading{display:flex;align-items:center;gap:12px;font-size:12px}.pick-heading b{color:${purple};font-size:14px}.pick-mark{width:200px;height:200px;margin:12px auto 3px}.pick-wordmark{text-align:center;font-size:22px;letter-spacing:-.7px;font-weight:600}.pick-note{color:#797b8c;text-align:center;font-size:11px;line-height:1.7;margin:13px 0 18px}.pick-sizes{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;border-top:1px solid #e6e6ee;padding-top:13px}.pick-sizes>span{display:flex;align-items:center;flex-direction:column;gap:7px}.pick-sizes i{display:block;font-style:normal}.pick-sizes small{font-size:9px;color:#797b8c}.pick-sizes .pick-negative{display:block;background:#1b1b24;padding:7px;width:58px;height:58px;border-radius:9px}.section-title{font-weight:500;font-size:13px;margin:24px 0 12px}.directions,.generations{border:1px solid #e6e6ee;background:#fff;border-radius:14px;padding:16px 24px;display:flex;justify-content:space-around;align-items:center;gap:16px}.direction{text-align:center}.direction>div{width:104px;height:104px;margin:auto}.direction p,.generation p{font-size:10px;color:#797b8c;margin:7px 0 0;line-height:1.6}.generation{text-align:center}.generation>div{width:100px;height:100px;margin:auto}.generation-arrow{color:#b4b0c4;font-size:22px}svg{display:block;width:100%;height:100%}.footer{font-size:10px;line-height:1.8;color:#797b8c;margin:19px 0 0}
  @media(max-width:800px){main{padding:28px 20px}.picks{grid-template-columns:1fr}.pick-mark{width:208px;height:208px}.pick-sizes{justify-content:space-around}.directions{display:grid;grid-template-columns:1fr 1fr}.generations{gap:8px;padding:14px 12px}.generation>div{width:76px;height:76px}.generation p{max-width:90px}.generation-arrow{font-size:16px}h1{font-size:25px}}
</style></head><body><main><p class="eyebrow">MOSAIC BASE / DIRECTION & RECURSION</p><h1>朝向与递归精修对照</h1><p class="intro">从 12 款中优先比较这三种：同向重复、均衡回旋、扩大递归区域。</p><div class="picks">${pickCards}</div><h2 class="section-title">同一款 B2，四个整体朝向</h2><div class="directions">${directionCards}</div><h2 class="section-title">递归关系：每一层，都在重复同一个结构</h2><div class="generations">${depthCards}</div><p class="footer">我的初选：B2 的两层递归，优先比较长模块在左与在下的朝向。三层用于观察延伸感，小尺寸细节需要进一步精修。<br>设计探索 · 尚未替换产品中的 Logo · 完整 12 款与交互设置见 index.html。</p></main></body></html>`;
await writeFile(resolve(dir, 'shortlist.html'), shortlist + '\n');
for (const pick of picks) {
  const variant = variants.find(item => item.id === pick.id);
  await writeFile(resolve(dir, `${pick.id}-${pick.rotation}deg-depth${pick.depth}.svg`), drawMark({ ...variant, ...pick, color: purple }) + '\n');
}
console.log('Generated 12 recursive composition variants and an interactive offline comparison. Production assets unchanged.');
