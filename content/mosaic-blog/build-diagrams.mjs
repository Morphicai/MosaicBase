import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const sharp = createRequire(new URL('../../packages/brand/package.json', import.meta.url))('sharp');
const output = resolve(import.meta.dirname, 'diagrams');
const text = (zh, en) => ({ 'zh-CN': zh, 'en-US': en });
const markSource = await readFile(new URL('../../packages/brand/assets/mosaic-base-mark.svg', import.meta.url), 'utf8');
const mark = [...markSource.matchAll(/<path d="([^"]+)"\s*\/>/g)].map(match => `<path d="${match[1]}"/>`).join('');
const coverTitles = {
  architecture: text('分层与组合', 'Layers and composition'),
  publishing: text('从草稿到读者', 'From draft to reader'),
  integration: text('独立应用，共享能力', 'Independent applications'),
};
const diagrams = {
  architecture: {
    title: text('Mosaic Base · 职责与组合', 'Mosaic Base · responsibilities and composition'),
    rows: [
      [text('页面与交互 / L0', 'Pages and interaction / L0'), text('Portal · 管理后台 · 独立 Zone 页面', 'Portal · Administration · independent Zone pages')],
      [text('平台能力 / L1', 'Platform capabilities / L1'), text('身份 · 权限 · Gateway · 内容 · 媒体 · 词条', 'Identity · permissions · Gateway · content · media · translations')],
      [text('独立业务 / L2', 'Independent business / L2'), text('自己的业务规则、数据与迁移 · 通过 SDK / HTTP 接入', 'Own rules, data and migrations · integrate through SDK / HTTP')],
    ],
    note: text('页面消费能力；平台路由到业务。应用数据保持独立。', 'Pages consume capabilities; the platform routes to business services. Data stays independent.'),
  },
  publishing: {
    title: text('一次发布如何到达用户', 'From draft to reader'),
    rows: [
      [text('01  编辑与预览', '01  Edit and preview'), text('正文 + 已登记媒体 → 草稿 → 授权预览', 'Body + registered media → draft → authorized preview')],
      [text('02  发布可见版本', '02  Publish a visible version'), text('发布 → 公开快照；下一版草稿不覆盖当前公开内容', 'Publish → public projection; a later draft stays private')],
      [text('03  通过 SDK 展示', '03  Render through SDKs'), text('文章 / 词条 API → SSR 或 CSR → 对应语言页面', 'Article / translation API → SSR or CSR → localized pages')],
    ],
    note: text('撤下后停止公开读取；缓存更新需要下一次请求，不是自动推送。', 'Withdrawal removes public access. Cache updates require another read, not an automatic push.'),
  },
  integration: {
    title: text('独立应用的接入流程', 'Integrating an independent application'),
    rows: [
      [text('01  独立启动', '01  Run independently'), text('应用进程 + 自有数据库 / 迁移 + health / manifest', 'Application process + own database / migrations + health / manifest')],
      [text('02  登记平台入口', '02  Register entry points'), text('服务目录 → scope / target / 权限 / 启停 → Gateway', 'Service directory → scope / target / access / enablement → Gateway')],
      [text('03  页面与受控管理', '03  Pages and delegated administration'), text('公开 Zone / API 读取已发布数据；管理入口检查限定身份', 'Public Zone / API reads published data; admin checks delegated identity')],
    ],
    note: text('当前 Notes 是公开读取 + 管理发布参考；完整 C 端用户写入属于后续任务。', 'Notes demonstrates public reads + admin publication. Complete C-end user writes are follow-up work.'),
  },
};
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
await mkdir(output, { recursive: true });
for (const [name, diagram] of Object.entries(diagrams)) {
  for (const locale of ['zh-CN', 'en-US']) {
    const cards = diagram.rows.map(([heading, detail], index) => {
      const y = 165 + index * 150;
      return `<rect x="64" y="${y}" width="1072" height="116" rx="18" fill="#f5f4ff" stroke="#d8d5f7"/><rect x="64" y="${y}" width="7" height="116" rx="3" fill="#7973e8"/><text x="98" y="${y + 42}" font-size="24" font-weight="600">${escape(heading[locale])}</text><text x="98" y="${y + 79}" font-size="20" fill="#545164">${escape(detail[locale])}</text>${index < 2 ? `<path d="M600 ${y + 125}v17m-7-7 7 7 7-7" stroke="#7973e8" stroke-width="3" fill="none"/>` : ''}`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="720" viewBox="0 0 1200 720"><rect width="1200" height="720" fill="#ffffff"/><g font-family="Arial, PingFang SC, sans-serif" fill="#252332"><text x="64" y="69" font-size="15" letter-spacing="3" fill="#7973e8">MOSAIC BASE</text><text x="64" y="118" font-size="32" font-weight="600">${escape(diagram.title[locale])}</text>${cards}<text x="64" y="661" font-size="17" fill="#696578">${escape(diagram.note[locale])}</text><text x="64" y="694" font-size="13" fill="#8c879d">Mosaic Base · Morphix · 2026</text></g></svg>`;
    await writeFile(resolve(output, `${name}.${locale}.svg`), svg + '\n');
    await sharp(Buffer.from(svg)).png().toFile(resolve(output, `${name}.${locale}.png`));
    const cover = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675"><rect width="1200" height="675" fill="#f5f4ff"/><g font-family="Arial, PingFang SC, sans-serif"><text x="76" y="224" fill="#7973e8" font-size="18" letter-spacing="4">MOSAIC BASE</text><text x="72" y="310" fill="#252332" font-size="46" font-weight="600">${escape(coverTitles[name][locale])}</text><text x="76" y="368" fill="#696578" font-size="22">${locale === 'zh-CN' ? '共享平台能力，业务拥有自己的页面与数据。' : 'Shared capabilities. Application-owned pages and data.'}</text><text x="76" y="573" fill="#8c879d" font-size="16">Morphix · 2026</text></g><g transform="translate(820 160) scale(0.56)" fill="#7973e8">${mark}</g></svg>`;
    await writeFile(resolve(output, `${name}-cover.${locale}.svg`), cover + '\n');
    await sharp(Buffer.from(cover)).png().toFile(resolve(output, `${name}-cover.${locale}.png`));
  }
}
console.log('Generated six bilingual diagrams and six covers from editable source.');
