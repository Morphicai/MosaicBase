import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const dir = dirname(fileURLToPath(import.meta.url));
const source = await readFile(resolve(dir, '../mosaic-three-block/mark.svg'), 'utf8');
const color = source.match(/fill="(#[\dA-Fa-f]{6})"/)[1];
// All variants retain exactly three modules and a full-width bottom base.
const variants = [
  { id:'A', name:'均衡', left:224, base:144, radius:20, note:'左宽右窄，底座约占 38%，适度圆角。' },
  { id:'B', name:'轻底座', left:248, base:128, radius:16, note:'上方宽窄差更明显，底座约占 33%。' },
  { id:'C', name:'反向', left:144, base:144, radius:20, note:'A 的镜像，视觉重心移到右侧。' },
  { id:'D', name:'硬朗', left:224, base:144, radius:10, note:'沿用 A 的比例，圆角减半。' },
];
function mark(v, fill = color) {
  const top = 384 - 16 - v.base;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="${fill}" role="img" aria-label="Mosaic Base ${v.id} ${v.name}"><rect x="64" y="64" width="${v.left}" height="${top}" rx="${v.radius}"/><rect x="${80+v.left}" y="64" width="${368-v.left}" height="${top}" rx="${v.radius}"/><rect x="64" y="${80+top}" width="384" height="${v.base}" rx="${v.radius}"/></svg>`;
}
await mkdir(dir, { recursive:true });
for(const v of variants) {
  v.svg = mark(v);
  await writeFile(resolve(dir, v.id+'.svg'), v.svg+'\n');
  await sharp(Buffer.from(v.svg)).resize(512,512).png().toFile(resolve(dir,v.id+'-512.png'));
}
const cards = variants.map(v => `<section class="card"><div class="heading"><h2><b>${v.id}</b>${v.name}</h2><a href="data:image/svg+xml;base64,${Buffer.from(v.svg).toString('base64')}" download="Mosaic-${v.id}.svg">SVG ↓</a></div><div class="mark">${v.svg}</div><p class="name">Mosaic Base</p><p class="note">${v.note}</p><div class="samples"><div class="actual">${[16,24,32].map(size=>`<span><i style="width:${size}px;height:${size}px">${v.svg}</i><small>${size}px</small></span>`).join('')}</div><div class="mono">${mark(v,'#000000')}</div></div></section>`).join('');
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mosaic Base · 三块比例对照</title><style>
*{box-sizing:border-box}:root{color-scheme:light;--bg:#f4f4f7;--surface:#fff;--ink:#24232e;--muted:#85818f;--line:#e8e5ee}body{margin:0;background:var(--bg);color:var(--ink);font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;-webkit-font-smoothing:antialiased}body.dark{color-scheme:dark;--bg:#15151d;--surface:#20202a;--ink:#f4f2fa;--muted:#aaa5b8;--line:#383441}main{max-width:1120px;margin:auto;padding:32px 38px 24px}header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:24px}.eyebrow{font-size:10px;letter-spacing:2px;color:var(--muted);margin:0 0 12px}h1{font-size:27px;font-weight:600;letter-spacing:-.7px;margin:0}.intro{font-size:12px;color:var(--muted);line-height:1.8;margin:11px 0 0}button{font:inherit;font-size:11px;cursor:pointer;border:1px solid var(--line);background:var(--surface);color:var(--ink);padding:9px 12px;border-radius:8px;white-space:nowrap}a:focus-visible,button:focus-visible{outline:3px solid #a69df5;outline-offset:4px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.card{background:var(--surface);border:1px solid var(--line);border-radius:15px;padding:19px 24px}.heading{display:flex;align-items:center;justify-content:space-between;gap:12px}h2{font-size:13px;font-weight:500;margin:0}h2 b{color:${color};font-size:15px;margin-right:12px}a{font-size:10px;color:var(--muted);text-decoration:none;padding:5px}.mark{width:192px;height:192px;margin:7px auto 0}svg{display:block;width:100%;height:100%}.name{text-align:center;font-size:22px;font-weight:600;letter-spacing:-.7px;margin:0}.note{text-align:center;font-size:11px;color:var(--muted);line-height:1.8;margin:12px 0 16px}.samples{display:flex;align-items:center;justify-content:space-between;border-top:1px solid var(--line);padding-top:12px}.actual{display:flex;align-items:flex-end;gap:25px}.actual>span{display:flex;align-items:center;flex-direction:column;gap:7px}.actual i{display:block}small{font-size:9px;color:var(--muted)}.mono{width:48px;height:48px;background:#fff;border-radius:8px;padding:3px}footer{font-size:10px;color:var(--muted);line-height:1.8;margin-top:19px}
@media(max-width:620px){main{padding:24px 18px}header{display:block}button{margin-top:16px}.grid{grid-template-columns:1fr}.card{padding:20px}.mark{width:208px;height:208px}h1{font-size:24px}.note{font-size:10px}}
</style></head><body><main><header><div><p class="eyebrow">MOSAIC BASE / THREE-BLOCK PROPORTIONS</p><h1>三个块，重新调整比例</h1><p class="intro">上方一宽一窄，底座更薄，圆角更克制。</p></div><button id="theme" type="button" aria-pressed="false">深色背景</button></header><div class="grid">${cards}</div><footer>四款均为三个块，沿用 ${color}。A / C 比较左右朝向，A / D 比较圆角，B 尝试更轻的底座。<br>设计提案 · 产品中的 Logo 尚未替换</footer></main><script>document.querySelector('#theme').addEventListener('click',event=>{const dark=document.body.classList.toggle('dark');event.currentTarget.setAttribute('aria-pressed',String(dark));event.currentTarget.textContent=dark?'浅色背景':'深色背景';});</script></body></html>`;
await writeFile(resolve(dir,'index.html'),page+'\n');
console.log('Generated four three-block proportion studies and an offline preview.');
