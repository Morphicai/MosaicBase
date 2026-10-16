import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const dir = dirname(fileURLToPath(import.meta.url));
// Reuse the three-block direction: two squares above one wide base.
const svg = await readFile(resolve(dir, '../mosaic-base-layer-study/A.svg'), 'utf8');
await mkdir(dir, { recursive: true });
await writeFile(resolve(dir, 'mark.svg'), svg);
await writeFile(resolve(dir, 'mark-black.svg'), svg.replace('#7973E8', '#000000'));
await writeFile(resolve(dir, 'mark-white.svg'), svg.replace('#7973E8', '#FFFFFF'));
await sharp(Buffer.from(svg)).resize(512, 512).png().toFile(resolve(dir, 'mark-512.png'));
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mosaic Base · 三块简约版</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f4f7;color:#24232e;font-family:Inter,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;-webkit-font-smoothing:antialiased}main{max-width:1080px;margin:auto;padding:36px}.title{font-size:13px;font-weight:500;margin:0 0 22px;color:#7b7788}.grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.panel{background:white;border-radius:18px;padding:40px 20px 42px}.dark{background:#1b1b24;color:white}.mark{width:256px;height:256px;margin:0 auto 16px}svg{display:block;width:100%;height:100%}.name{text-align:center;font-size:29px;font-weight:600;letter-spacing:-1px;margin:0}.caption{text-align:center;color:#8e899a;font-size:12px;margin:25px 0 0}.sizes{display:flex;justify-content:center;align-items:flex-end;gap:40px;margin-top:28px}.size{display:flex;flex-direction:column;align-items:center;gap:10px;color:#8e899a;font-size:10px}.size i{display:block}footer{font-size:10px;color:#9a95a4;text-align:center;margin-top:25px}
@media(max-width:620px){main{padding:24px 18px}.grid{grid-template-columns:1fr}.mark{width:220px;height:220px}.panel{padding:26px 20px 32px}.name{font-size:26px}}
</style></head><body><main><p class="title">Mosaic Base / 三块简约版</p><div class="grid"><section class="panel"><div class="mark">${svg}</div><p class="name">Mosaic Base</p></section><section class="panel dark"><div class="mark">${svg}</div><p class="name">Mosaic Base</p></section></div><p class="caption">上方两块组件，下方一块基座。</p><div class="sizes">${[16,24,32,48].map(size => `<span class="size"><i style="width:${size}px;height:${size}px">${svg}</i><span>${size}px</span></span>`).join('')}</div><footer>设计提案</footer></main></body></html>`;
await writeFile(resolve(dir, 'index.html'), page + '\n');
console.log('Generated the three-block mark and preview.');
