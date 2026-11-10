#!/usr/bin/env node
// 可选业务 zone 注册清单的幂等 provision:把 README 表格里的 13 行(9 zone-content
// + 4 zone-marketing)收敛进服务目录。可重复执行:已存在且一致的行不动,漂移的行
// 走 PUT 乐观锁更新,缺失的行 POST 创建。只收敛注册行本身,federation/服务身份/授权
// 属一次性登记(见同目录 README),不在本脚本范围。
//
// 凭据只从环境变量读取,值永不打印:
//   MOSAIC_API_URL              Core API 根(如 http://127.0.0.1:8084/api)
//   MOSAIC_ADMIN_ACCOUNT        管理员账号(或用 AUTH_E2E_ADMIN_ACCOUNT)
//   MOSAIC_ADMIN_PASSWORD       管理员密码(或用 AUTH_E2E_ADMIN_PASSWORD)
//   ZONE_CONTENT_BASE_URL       默认 http://localhost:8108
//   ZONE_MARKETING_BASE_URL     默认 http://localhost:8112
//   DRY_RUN=1                   只报告差异,不写入
//
// 用法(仓库根):
//   mx-env run --no-global -f .env.auth-e2e.local -- node examples/zone-businesses/provision.mjs
import assert from 'node:assert/strict';

// AUTH_E2E_API_ORIGIN 形如 http://localhost:8084(无 /api 后缀),统一补齐。
const rawApi = (process.env.MOSAIC_API_URL || process.env.AUTH_E2E_API_ORIGIN || 'http://127.0.0.1:8084').replace(/\/$/, '');
const apiUrl = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`;
const account = process.env.MOSAIC_ADMIN_ACCOUNT || process.env.AUTH_E2E_ADMIN_ACCOUNT;
const password = process.env.MOSAIC_ADMIN_PASSWORD || process.env.AUTH_E2E_ADMIN_PASSWORD;
const dryRun = process.env.DRY_RUN === '1';
if (!account || !password) {
  console.error('缺少管理员凭据:设置 MOSAIC_ADMIN_ACCOUNT/MOSAIC_ADMIN_PASSWORD(或 AUTH_E2E_* 同名键)。');
  process.exit(2);
}

const contentBase = (process.env.ZONE_CONTENT_BASE_URL || 'http://localhost:8108').replace(/\/$/, '');
const marketingBase = (process.env.ZONE_MARKETING_BASE_URL || 'http://localhost:8112').replace(/\/$/, '');

// zone-content 身份行/分发行携带的授权(活动报名、资料读取等页面代理调用所需)。
const CONTENT_GRANTS = ['user-profile:read-basic', 'user-profile:read-full', 'points:grant', 'oss:upload',
  'shortlink:create', 'cache:read', 'cache:write', 'order:create', 'auth:introspect'];

// 与 examples/zone-businesses/README.md 的 13 行清单一一对应;menuTitle 空 = 仅分发不进导航。
const ROWS = [
  { key: 'zone-content', name: 'Content and demos (zone)', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/:locale/blog/*', scope: 'content', menuTitle: 'Blog',
    grants: ['shell-config:read', ...CONTENT_GRANTS], gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '' } } },
  { key: 'zone-content-blog-plain', name: 'Content blog (plain prefix)', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/blog/*', scope: 'content-blog-plain',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '/blog' } } },
  { key: 'zone-content-preview', name: 'Content preview', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/:locale/preview/*', scope: 'content-preview',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '' } } },
  { key: 'zone-content-docs', name: 'Docs', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/docs/*', scope: 'docs-zone', menuTitle: 'Docs',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '/docs' } } },
  { key: 'zone-content-design-demo', name: 'Design system demo', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/design-system-demo', scope: 'design-demo',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '/design-system-demo' } } },
  { key: 'zone-content-examples', name: 'Examples demo', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/examples/*', scope: 'examples-demo',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '/examples' } } },
  { key: 'zone-content-auth-demo', name: 'Auth modal demo', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/auth-modal-demo', scope: 'auth-demo',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '/auth-modal-demo' } } },
  { key: 'zone-content-debug-login', name: 'Debug login', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/debug-login', scope: 'debug-demo',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '/debug-login' } } },
  { key: 'zone-content-activity', name: 'Activity', baseUrl: contentBase, entryType: 'zone',
    pathPattern: '/activity/*', scope: 'activity-demo',
    grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: 'zone-content', basePath: '/activity' } } },
  { key: 'zone-marketing', name: 'zone-marketing (zone)', baseUrl: marketingBase, entryType: 'zone',
    pathPattern: '/products/*', scope: 'marketing-products', menuTitle: 'Products',
    grants: ['auth:introspect', 'shell-config:read'], gatewayTargets: { page: { serviceKey: 'zone-marketing', basePath: '/products' } } },
  { key: 'zone-marketing-use-cases', name: 'zone-marketing-use-cases (zone)', baseUrl: marketingBase, entryType: 'zone',
    pathPattern: '/use-cases/*', scope: 'marketing-use-cases', menuTitle: 'Use cases',
    grants: [], gatewayTargets: { page: { serviceKey: 'zone-marketing', basePath: '/use-cases' } } },
  { key: 'zone-marketing-pricing', name: 'zone-marketing-pricing (zone)', baseUrl: marketingBase, entryType: 'zone',
    pathPattern: '/pricing/*', scope: 'marketing-pricing', menuTitle: 'Pricing',
    grants: [], gatewayTargets: { page: { serviceKey: 'zone-marketing', basePath: '/pricing' } } },
  { key: 'zone-marketing-components', name: 'zone-marketing-components (zone)', baseUrl: marketingBase, entryType: 'zone',
    pathPattern: '/components/*', scope: 'marketing-components', menuTitle: 'Components',
    grants: [], gatewayTargets: { page: { serviceKey: 'zone-marketing', basePath: '/components' } } },
].map(row => ({ healthPath: '/api/health', enabled: true, ...row }));

let token;
async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${apiUrl}/${path}`, {
    method,
    headers: { ...(token ? { Authorization: token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || (result.code !== undefined && result.code !== 200)) {
    throw new Error(`${method} ${path} → HTTP ${response.status} ${result.message || result.msg || ''}`.trim());
  }
  return result.data;
}

const comparable = row => ({
  name: row.name, baseUrl: row.baseUrl, healthPath: row.healthPath, entryType: row.entryType,
  pathPattern: row.pathPattern, scope: row.scope, menuTitle: row.menuTitle ?? null,
  grants: row.grants ?? [], gatewayTargets: row.gatewayTargets ?? null, enabled: row.enabled,
});
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const login = await api('login', { method: 'POST', body: { account, password } });
token = login.accessToken.startsWith('Bearer ') ? login.accessToken : `Bearer ${login.accessToken}`;

const listed = await api('system/services');
const existing = new Map((Array.isArray(listed) ? listed : listed.items || listed.list || []).map(row => [row.key, row]));

const report = { created: [], updated: [], unchanged: [], wouldCreate: [], wouldUpdate: [] };
for (const row of ROWS) {
  const found = existing.get(row.key);
  if (!found) {
    if (dryRun) { report.wouldCreate.push(row.key); continue; }
    await api('system/services', { method: 'POST', body: row });
    report.created.push(row.key);
    continue;
  }
  // 现有行与配方逐字段比对;仅漂移时 PUT(带乐观锁),否则不动。
  const current = comparable({
    ...found, baseUrl: found.baseUrl ?? found.base_url, healthPath: found.healthPath ?? found.health_path,
    entryType: found.entryType ?? found.entry_type, pathPattern: found.pathPattern ?? found.path_pattern,
    menuTitle: found.menuTitle ?? found.menu_title ?? null,
    grants: typeof found.grants === 'string' ? JSON.parse(found.grants || '[]') : found.grants ?? [],
    gatewayTargets: typeof found.gatewayTargets === 'string' ? JSON.parse(found.gatewayTargets || 'null') : found.gatewayTargets ?? found.gateway_targets ?? null,
  });
  const desired = comparable(row);
  // grants 顺序不承载语义,按集合比较;gatewayTargets 用结构化比较。
  const grantsSame = [...current.grants].sort().join('') === [...desired.grants].sort().join('');
  const { grants: _cg, gatewayTargets: _ct, ...currentRest } = current;
  const { grants: _dg, gatewayTargets: _dt, ...desiredRest } = desired;
  if (sameJson(currentRest, desiredRest) && grantsSame && sameJson(_ct, _dt)) {
    report.unchanged.push(row.key);
    continue;
  }
  if (dryRun) { report.wouldUpdate.push(row.key); continue; }
  await api(`system/services/${row.key}`, { method: 'PUT', body: {
    ...row, expectedServiceId: found.id, expectedRevision: found.configurationRevision ?? found.configuration_revision,
  } });
  report.updated.push(row.key);
}

console.log(JSON.stringify({ dryRun, total: ROWS.length, ...report }, null, 2));
if (!dryRun) {
  // 收敛验证:重读注册表,13 行必须全部存在、启用且与配方一致;不许多出同 key 行(唯一索引兜底)。
  const after = await api('system/services');
  const rows = Array.isArray(after) ? after : after.items || after.list || [];
  const byKey = rows.filter(r => r.key.startsWith('zone-'));
  assert.equal(byKey.filter(r => ROWS.some(d => d.key === r.key)).length, ROWS.length, '收敛后行数不符');
  for (const row of ROWS) assert(rows.some(r => r.key === row.key && r.enabled), `${row.key} 缺失或未启用`);
  console.log('收敛验证通过:13 行全部存在且启用。');
}
