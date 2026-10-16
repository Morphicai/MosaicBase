import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const dir = dirname(fileURLToPath(import.meta.url));
const source = await readFile(resolve(dir, '../../assets/mosaic-base-mark.svg'), 'utf8');
const color = source.match(/fill="(#[\dA-Fa-f]{6})"/)[1];
const previous = await readFile(resolve(dir, '../mosaic-base-layer-study/C.svg'), 'utf8');
// C refinement: base height 182 -> 156; upper area 182 -> 208.
// The final two modules grow from 85×85 to 96×98 for clearer small-size rendering.
// Keep one subdivision, with optically adjusted corners and narrower inner seams.
const geometry = [
  [64,64,182,208,30],
  [266,64,74,208,14],
  [352,64,96,98,16],
  [352,174,96,98,16],
  [64,292,384,156,28],
];
const mark = (fill = color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="${fill}" role="img" aria-label="Mosaic Base 基座与递归精修稿">${geometry.map(([x,y,w,h,r]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`).join('')}</svg>`;
await mkdir(dir, { recursive: true });
const svg = mark();
for (const [name, fill] of [['mark',color],['mark-black','#000000'],['mark-white','#FFFFFF']]) {
  await writeFile(resolve(dir, name + '.svg'), mark(fill) + '\n');
}
for (const size of [16,24,32,48,512]) {
  await sharp(Buffer.from(svg)).resize(size,size).png().toFile(resolve(dir, `mark-${size}.png`));
}
const sizes = [16,24,32,48,64].map(size => `<span class="sample"><i style="width:${size}px;height:${size}px">${svg}</i><small>${size}px</small></span>`).join('');
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mosaic Base · 基座与递归精修</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f4f7;color:#24232e;font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}main{max-width:1200px;margin:auto;padding:38px 40px 26px}.eyebrow{font-size:10px;letter-spacing:2px;color:#858291;margin:0 0 12px}h1{font-size:29px;font-weight:600;letter-spacing:-.7px;margin:0}.intro{font-size:13px;color:#858291;line-height:1.8;margin:12px 0 26px}.heroes{display:grid;grid-template-columns:1fr 1fr;gap:18px}.panel{background:#fff;border:1px solid #e8e6ed;border-radius:16px;padding:23px 26px;min-width:0}.dark{background:#1b1b24;border-color:#1b1b24;color:#fff}.label{font-size:10px;color:#8c899a;margin:0}.hero-mark{width:242px;height:242px;margin:12px auto 0}svg{display:block;width:100%;height:100%}.wordmark{font-size:29px;font-weight:600;letter-spacing:-1px;text-align:center;margin:0 0 22px}.details{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:18px}.sizes{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin:21px 0 7px}.sample{display:flex;flex-direction:column;align-items:center;gap:11px}.sample i{display:block}small{font-size:10px;color:#8c899a}.comparison{display:flex;align-items:center;justify-content:center;gap:29px;margin-top:10px}.comparison figure{margin:0;text-align:center}.comparison figure>span{display:block;width:82px;height:82px}.comparison figcaption{font-size:10px;color:#8c899a;margin-top:5px}.arrow{font-size:22px;color:#b9b4c6;margin-top:-12px}.note{font-size:11px;color:#8c899a;line-height:1.8;margin:14px 0 0}.usage{margin-top:18px}.header-preview{display:flex;align-items:center;gap:12px;margin-top:18px;padding:15px 0;border-top:1px solid #eceaf1;border-bottom:1px solid #eceaf1}.header-logo{display:block;width:36px;height:36px;flex-shrink:0}.header-name{font-size:18px;font-weight:600;letter-spacing:-.6px}.nav{margin-left:auto;display:flex;gap:23px;font-size:11px;color:#8c899a}.mono-row{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-top:16px}.mono-icons{display:flex;gap:13px;align-items:center}.mono-icons span{display:block;width:44px;height:44px}.mono-icons .negative{background:#1b1b24;border-radius:8px;padding:3px}.mono-copy{font-size:11px;color:#8c899a;line-height:1.8}footer{font-size:10px;color:#9691a2;margin-top:20px;line-height:1.8}
@media(max-width:620px){main{padding:24px 18px}.heroes,.details{grid-template-columns:1fr}h1{font-size:25px}.hero-mark{width:224px;height:224px}.panel{padding:21px}.nav{gap:12px}.nav span:last-child{display:none}.mono-row{align-items:flex-start}.mono-copy{max-width:170px}}
</style></head><body><main><p class="eyebrow">MOSAIC BASE / REFINED MARK</p><h1>稳定的基座，持续组合的模块</h1><p class="intro">五块图形，一次递归。降低基座的重量，让上方模块更舒展。</p><div class="heroes"><section class="panel"><p class="label">浅色 / 品牌紫</p><div class="hero-mark">${svg}</div><p class="wordmark">Mosaic Base</p></section><section class="panel dark"><p class="label">深色 / 品牌紫</p><div class="hero-mark">${svg}</div><p class="wordmark">Mosaic Base</p></section></div><div class="details"><section class="panel"><p class="label">实际尺寸 / 同一矢量轮廓</p><div class="sizes">${sizes}</div><p class="note">24px 及以上优先；16px 的内部细缝仍较细。</p></section><section class="panel"><p class="label">C 款 → 精修</p><div class="comparison"><figure><span>${previous}</span><figcaption>原 C 款</figcaption></figure><span class="arrow" aria-hidden="true">→</span><figure><span>${svg}</span><figcaption>基座更轻，小块更清楚</figcaption></figure></div></section></div><section class="panel usage"><p class="label">页头尺寸示意 / 36px</p><div class="header-preview"><span class="header-logo">${svg}</span><span class="header-name">Mosaic Base</span><div class="nav"><span>概览</span><span>应用</span><span>文档</span></div></div><div class="mono-row"><div class="mono-icons"><span>${mark('#000000')}</span><span class="negative">${mark('#FFFFFF')}</span></div><span class="mono-copy">基座承载整体，右上角重复组合规则。<br>纯黑与反白保留相同结构。</span></div></section><footer>精修提案 · ${color} · 产品中的 Logo 尚未替换</footer></main></body></html>`;
await writeFile(resolve(dir, 'index.html'), page + '\n');
console.log('Generated refined C mark, monochrome SVGs, PNG sizes and a self-contained presentation.');
