import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import SourceManager, { MethodPanel } from './SourceManager';
import ProjectLogin from './ProjectLogin';
import PublishDrawer from './PublishDrawer';
import { authConsoleApi } from '../../apis/auth';
import { hasPerm } from '../../utils/PermissionManager';

jest.mock('../../apis/auth', () => ({ authConsoleApi: {
  createSource: jest.fn(), configureSource: jest.fn(), integrationMethods: jest.fn(), summary: jest.fn(), checkConnection: jest.fn(),
  importIntegrationMethod: jest.fn(), bindConnection: jest.fn(), updateBinding: jest.fn(),
  startSupabaseOAuth: jest.fn(), sourceChecks: jest.fn(),
  deleteIntegration: jest.fn(), inspection: jest.fn(), inspect: jest.fn(),
  publicConfig: jest.fn(), setConnectionStatus: jest.fn(), setIntegrationStatus: jest.fn(),
} }));
jest.mock('../../utils/PermissionManager', () => ({ hasPerm: jest.fn() }));
jest.mock('../../theme/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }));
jest.mock('../../shared/components/PermButton', () => ({ __esModule: true, default: ({ children, code, what, confirm, loading, danger, ...props }) => <button {...props} onClick={confirm ? () => { if (globalThis.confirm(confirm.title)) return confirm.onConfirm(); } : props.onClick}>{children}</button> }));

beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() });
});
beforeEach(() => {
  jest.clearAllMocks();
  hasPerm.mockReturnValue(true);
  authConsoleApi.publicConfig.mockResolvedValue(ok({ methods: [] }));
});
const ok = data => ({ success: true, data });
const realms = [{ realmId: 'r1', realmKey: 'shop', name: '商城' }, { realmId: 'r2', realmKey: 'content', name: '内容站' }];
const empty = { realms, connections: [], bindings: [], identityDomains: [] };
const catalog = [{ providerKind: 'supabase', displayName: 'Supabase', sourceKind: 'integration',
  sourcePublicFields: [{ key: 'projectUrl', label: '项目地址', type: 'url', required: true },
    { key: 'redirectUri', label: '平台回调地址', type: 'url', required: true, readOnly: true, defaultValue: 'http://localhost:8084/api/auth/callback' }],
  runtimeSecretFields: [{ key: 'clientKey', label: 'Supabase 公共客户端 Key', type: 'secret', required: true }],
  provisioningCredentialFields: [],
}];

async function select(label, option) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByText(option, { selector: '.ant-select-item-option-content' }));
}

test('source wizard derives the form from the adapter, saves once, clears secret fields and edits the existing source without recreating it', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-generated', displayName: '产品账号', credentialRef: 'authcred_fixture', enabled: true };
  authConsoleApi.createSource.mockResolvedValue(ok({ sourceType: 'integration', sourceKey: saved.integrationKey, source: saved }));
  authConsoleApi.configureSource.mockResolvedValue(ok({ ...saved, displayName: '更新名称' }));
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  render(<SourceManager integrations={[]} summary={empty} catalog={catalog} onSaved={jest.fn(async () => {})} />);
  fireEvent.click(screen.getByRole('button', { name: '接入认证来源' }));
  await select('认证来源类型', 'Supabase');
  fireEvent.change(screen.getByLabelText('来源名称'), { target: { value: '产品账号' } });
  fireEvent.click(screen.getByRole('button', { name: '填写连接配置' }));
  await screen.findByLabelText('项目地址');
  expect(screen.queryByLabelText('Issuer')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('JWKS URL')).not.toBeInTheDocument();
  expect(screen.getByLabelText('平台回调地址')).toHaveValue('http://localhost:8084/api/auth/callback');
  fireEvent.change(screen.getByLabelText('项目地址'), { target: { value: 'https://project.supabase.co' } });
  fireEvent.change(screen.getByLabelText('Supabase 公共客户端 Key'), { target: { value: 'fixture-key' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并选择登录方式' }));
  await screen.findByRole('button', { name: '完成接入' });
  expect(screen.queryByRole('button', { name: '选择项目发布' })).not.toBeInTheDocument();
  expect(authConsoleApi.createSource).toHaveBeenCalledWith(expect.objectContaining({ displayName: '产品账号', providerKind: 'supabase', values: {
    projectUrl: 'https://project.supabase.co', redirectUri: 'http://localhost:8084/api/auth/callback', clientKey: 'fixture-key',
  } }));
  expect(authConsoleApi.bindConnection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '编辑连接配置' }));
  await screen.findByLabelText('Supabase 公共客户端 Key');
  expect(screen.getByLabelText('Supabase 公共客户端 Key')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('来源名称'), { target: { value: '更新名称' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并选择登录方式' }));
  await waitFor(() => expect(authConsoleApi.configureSource).toHaveBeenCalled());
  expect(authConsoleApi.createSource).toHaveBeenCalledTimes(1);
  expect(authConsoleApi.configureSource.mock.calls[0].slice(0, 2)).toEqual(['integration', 'supabase-generated']);
  expect(authConsoleApi.configureSource.mock.calls[0][2].values.clientKey).toBeUndefined();
});

test('project publishing retains both Google paths, reuses the exact selected connection and supports another project without importing credentials again', async () => {
  const connections = [
    { connectionId: 'c1', connectionKey: 'auth0-google', integrationId: 'i1', displayName: 'Google', methodKind: 'google', enabled: true, check: { configuration: 'passed', signIn: 'passed' } },
    { connectionId: 'c2', connectionKey: 'supabase-google', integrationId: 'i2', displayName: 'Google', methodKind: 'google', enabled: true, check: { configuration: 'passed', signIn: 'passed' } },
  ];
  authConsoleApi.bindConnection.mockResolvedValue(ok({}));
  render(<ProjectLogin summary={{ ...empty, connections }} integrations={[{ integrationId: 'i1', displayName: 'Auth0 主认证' }, { integrationId: 'i2', displayName: 'Supabase 产品账号' }]} onSaved={jest.fn(async () => {})} />);
  expect(screen.getAllByRole('button', { name: '发布到项目' })).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: '发布到项目' })[1]);
  await screen.findByLabelText('目标项目');
  await select('目标项目', '内容站');
  fireEvent.change(screen.getByLabelText('前台按钮名称'), { target: { value: 'Google · 产品账号' } });
  fireEvent.click(screen.getByRole('button', { name: '发布', exact: true }));
  await waitFor(() => expect(authConsoleApi.bindConnection).toHaveBeenCalledWith('content', expect.objectContaining({
    connectionId: 'c2', enabled: true, bindingConfig: { displayName: 'Google · 产品账号' },
  })));
  expect(authConsoleApi.createSource).not.toHaveBeenCalled();
  expect(authConsoleApi.importIntegrationMethod).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(screen.queryByText('正在读取项目公开登录配置…')).not.toBeInTheDocument());
});

test('a configured path can be published without a login trial step', async () => {
  const connection = { connectionId: 'c1', connectionKey: 'pending-google', displayName: 'Google', methodKind: 'google', enabled: true, check: { configuration: 'passed' } };
  render(<ProjectLogin summary={{ ...empty, connections: [connection] }} integrations={[]} onSaved={jest.fn()} />);
  await waitFor(() => expect(screen.queryByText('正在读取项目公开登录配置…')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: '发布到项目' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByRole('button', { name: '发布', exact: true })).not.toBeDisabled();
  expect(within(drawer).queryByText(/试登录/)).not.toBeInTheDocument();
});

test('project list retains all adapter kinds and previews the effective public methods without requiring a trial', async () => {
  const connections = ['apple', 'microsoft', 'corporate-sso', 'paused'].map((kind, index) => ({
    connectionId: 'c' + index, connectionKey: 'path-' + kind, methodKind: kind, displayName: kind,
    enabled: kind !== 'paused', driverDeployed: true, check: { configuration: 'passed', signIn: 'pending', reasonCode: 'trial_optional' },
  }));
  const bindings = connections.map((connection, index) => ({
    realmConnectionId: 'b' + index, realmId: 'r1', connectionId: connection.connectionId, enabled: true,
    displayOrder: index, bindingConfig: { displayName: connection.displayName + ' · 商城' },
  }));
  const methods = [connections[2], connections[0]].map((connection, displayOrder) => ({
    connectionKey: connection.connectionKey, kind: connection.methodKind, interaction: 'redirect',
    displayName: connection.displayName + ' · 商城', displayOrder,
  }));
  // The server can exclude a published path (e.g. a stale project inspection).
  authConsoleApi.publicConfig.mockResolvedValue(ok({ methods }));
  render(<ProjectLogin summary={{ ...empty, connections, bindings }} integrations={[]} onSaved={jest.fn()} />);
  const rows = screen.getAllByRole('row').slice(1);
  expect(rows).toHaveLength(4);
  for (const connection of connections) expect(screen.getByText(connection.connectionKey)).toBeInTheDocument();
  expect(within(rows[0]).getByText('配置已就绪')).toBeInTheDocument();
  expect(within(rows[0]).getByText('配置已就绪')).toBeInTheDocument();
  const preview = screen.getByRole('region', { name: '项目登录按钮预览' });
  await within(preview).findByText('apple · 商城');
  expect(Array.from(preview.querySelectorAll('.auth-preview-button')).map(button => button.textContent))
    .toEqual(['corporate-sso · 商城', 'apple · 商城']);
  expect(within(preview).queryByText('microsoft · 商城')).not.toBeInTheDocument();
  expect(within(preview).queryByText('paused · 商城')).not.toBeInTheDocument();
});

test('project preview refreshes after publication and isolates the selected realm', async () => {
  const connection = { connectionId: 'c1', connectionKey: 'apple-id', methodKind: 'apple', displayName: 'Apple', enabled: true, check: { configuration: 'passed', signIn: 'pending' } };
  const summary = { ...empty, connections: [connection] };
  const { rerender } = render(<ProjectLogin summary={summary} integrations={[]} onSaved={jest.fn()} />);
  await waitFor(() => expect(authConsoleApi.publicConfig).toHaveBeenCalledWith('shop'));
  await waitFor(() => expect(screen.queryByText('正在读取项目公开登录配置…')).not.toBeInTheDocument());
  authConsoleApi.publicConfig.mockImplementation(realmKey => Promise.resolve(ok({ methods: realmKey === 'shop' ? [
    { connectionKey: 'apple-id', kind: 'apple', interaction: 'redirect', displayName: 'Apple · 商城', displayOrder: 0 },
  ] : [] })));
  rerender(<ProjectLogin summary={{ ...summary, bindings: [{ realmConnectionId: 'b1', realmId: 'r1', connectionId: 'c1', enabled: true }] }} integrations={[]} onSaved={jest.fn()} />);
  const preview = screen.getByRole('region', { name: '项目登录按钮预览' });
  await within(preview).findByText('Apple · 商城');
  await select('当前项目', '内容站');
  await waitFor(() => expect(authConsoleApi.publicConfig).toHaveBeenLastCalledWith('content'));
  await waitFor(() => expect(within(preview).queryByText('Apple · 商城')).not.toBeInTheDocument());
  expect(screen.getByRole('button', { name: '发布到项目' })).toBeInTheDocument();
});

test('project preview reports a read failure instead of suggesting nothing is published', async () => {
  authConsoleApi.publicConfig.mockResolvedValue({ success: false, msg: '项目已停用' });
  render(<ProjectLogin summary={empty} integrations={[]} onSaved={jest.fn()} />);
  const preview = screen.getByRole('region', { name: '项目登录按钮预览' });
  expect(await within(preview).findByText('项目已停用')).toBeInTheDocument();
});

test('a late preview response from the previous realm cannot replace the selected project', async () => {
  let resolvePrevious;
  authConsoleApi.publicConfig.mockImplementation(realmKey => realmKey === 'shop' ? new Promise(resolve => { resolvePrevious = resolve; }) : Promise.resolve(ok({
    methods: [{ connectionKey: 'content-login', displayName: '内容站登录', displayOrder: 0 }],
  })));
  render(<ProjectLogin summary={empty} integrations={[]} onSaved={jest.fn()} />);
  await select('当前项目', '内容站');
  const preview = screen.getByRole('region', { name: '项目登录按钮预览' });
  await within(preview).findByText('内容站登录');
  await act(async () => { resolvePrevious(ok({ methods: [{ connectionKey: 'shop-login', displayName: '商城登录', displayOrder: 0 }] })); });
  expect(within(preview).getByText('内容站登录')).toBeInTheDocument();
  expect(within(preview).queryByText('商城登录')).not.toBeInTheDocument();
});

test('deletion requires confirmation, targets the selected provider and refreshes only after success', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-delete', providerKind: 'supabase', displayName: '测试来源', enabled: true };
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  authConsoleApi.deleteIntegration.mockResolvedValue(ok({ deleted: true }));
  const onSaved = jest.fn();
  render(<SourceManager integrations={[saved]} summary={empty} catalog={catalog} onSaved={onSaved} />);
  fireEvent.click(screen.getByRole('button', { name: '来源操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除来源' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /删除来源/ }));
  await waitFor(() => expect(authConsoleApi.deleteIntegration).toHaveBeenCalledWith('supabase-delete'));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
});

test('a source with associated users is retained and its deletion reason is displayed', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-used', providerKind: 'supabase', displayName: '使用中的来源', enabled: true };
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  authConsoleApi.deleteIntegration.mockResolvedValue({ success: false, msg: '此来源已关联用户身份或用户会话，不能删除。' });
  const onSaved = jest.fn();
  render(<SourceManager integrations={[saved]} summary={empty} catalog={catalog} onSaved={onSaved} />);
  fireEvent.click(screen.getByRole('button', { name: '来源操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除来源' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /删除来源/ }));
  await screen.findByText('此来源已关联用户身份或用户会话，不能删除。');
  expect(onSaved).not.toHaveBeenCalled();
  expect(screen.getAllByText('使用中的来源').length).toBeGreaterThan(0);
});

test('an imported draft missing its runtime key offers configuration and cannot be tried or published', async () => {
  const configure = jest.fn();
  const source = { sourceType: 'integration', sourceKey: 'supabase-missing-key', providerKind: 'supabase', name: 'Supabase', enabled: true };
  const method = { methodKey: 'google', kind: 'google', interaction: 'redirect', displayName: 'Google', supported: true, upstreamState: 'enabled', connectionKey: 'google-draft', localEnabled: true,
    check: { configuration: 'failed', signIn: 'unavailable', reasonCode: 'runtime_client_key_missing', message: '请在接入与检查中完成连接配置。' }, realms: [] };
  render(<MethodPanel source={source} summary={{ ...empty, connections: [{ connectionKey: 'google-draft' }] }} directoryState={{ directory: { integration: { syncStatus: 'discovered' }, methods: [method] }, methods: [method], reload: jest.fn(), loading: false }} onSaved={jest.fn()} onConfigure={configure} />);
  expect(screen.getByText('需要配置')).toBeInTheDocument();
  expect(screen.getByText('请在接入与检查中完成连接配置。')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '试登录' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '发布到项目' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Google的更多操作' }));
  expect(screen.queryByRole('menuitem', { name: '试登录（可选）' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '完成接入' }));
  expect(configure).toHaveBeenCalledTimes(1);
});

test('provider configuration uses the connection tab without management OAuth or upstream editing', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-existing', providerKind: 'supabase', displayName: 'Existing', enabled: true, publicConfig: {} };
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  authConsoleApi.inspection.mockResolvedValue(ok({ connectionStatus: 'needs_setup', observedAt: '2026-10-02T00:00:00Z', coverage: { description: 'public settings' }, issues: [], actions: [] }));
  render(<SourceManager integrations={[saved]} summary={empty} catalog={catalog} onSaved={jest.fn()} />);
  expect(screen.queryByRole('button', { name: '连接 Supabase' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: '上游设置' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: '接入与检查' }));
  await screen.findByText('public settings');
  expect(screen.queryByLabelText('Google Client ID')).not.toBeInTheDocument();
});

test('a separately deployed project exposes its missing business return address', async () => {
  render(<ProjectLogin summary={empty} integrations={[]} onSaved={jest.fn()} />);
  expect(screen.getByText('项目尚未设置登录返回地址')).toBeInTheDocument();
  expect(screen.getByText(/供应商允许回调仍使用平台/)).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('正在读取项目公开登录配置…')).not.toBeInTheDocument());
});

test('configured methods show adapter support and exact IDs, while unconfigured methods use provider guidance', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supplier', providerKind: 'supabase', displayName: 'Product Auth', enabled: true };
  const connection = { connectionId: 'c1', connectionKey: 'google-path-id', integrationId: 'i1', enabled: true, methodKind: 'google' };
  const methods = [
    { methodKey: 'apple', kind: 'apple', displayName: 'Apple', listed: true, supported: false, upstreamState: 'enabled', check: { signIn: 'not_imported' } },
    { methodKey: 'google', kind: 'google', displayName: 'Google', listed: true, supported: true, interaction: 'redirect', connectionKey: connection.connectionKey, upstreamState: 'enabled', localEnabled: true, check: { configuration: 'passed', signIn: 'passed' } },
    { methodKey: 'discord', kind: 'discord', displayName: 'Discord', listed: false, supported: false, upstreamState: 'disabled' },
    { methodKey: 'hidden', kind: 'custom', displayName: 'Plugin hidden', listed: false, supported: true, upstreamState: 'enabled' },
    { methodKey: 'previous', kind: 'google', displayName: 'Previous path', listed: false, supported: true, connectionKey: 'previous-path', upstreamState: 'disabled', check: { signIn: 'unavailable' } },
  ];
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods, inspection: { actions: [{ key: 'console', kind: 'open_dashboard', label: 'Configure provider', url: 'https://supabase.com/dashboard/project/fixture/auth/providers' }] } }));
  render(<SourceManager integrations={[saved]} summary={{ ...empty, connections: [connection] }} catalog={catalog} onSaved={jest.fn()} />);
  await screen.findByText('Google');
  const apple = await screen.findByText('Apple');
  expect(apple.closest('tr')).toHaveTextContent('适配器暂不支持');
  expect(screen.queryByText('Discord')).not.toBeInTheDocument();
  expect(screen.queryByText('Plugin hidden')).not.toBeInTheDocument();
  expect(screen.queryByText('Previous path')).not.toBeInTheDocument();
  expect(screen.getByText(/方式 ID：/)).toHaveTextContent('google-path-id');
  expect(screen.getByRole('link', { name: 'Configure provider' })).toHaveAttribute('rel', 'noopener noreferrer');
  expect(screen.queryByText(/填写管理凭据/)).not.toBeInTheDocument();
});

test('a standalone adapter-defined kind is supported and uses its declared redirect interaction', async () => {
  const connection = { connectionId: 'custom', connectionKey: 'company-login', driverKey: 'custom-oidc', methodKind: 'corporate-sso', driverDeployed: true,
    displayName: 'Company login', enabled: true, resourceKind: 'standard', check: { configuration: 'passed', signIn: 'passed' } };
  const plugin = { providerKind: 'company', displayName: 'Company', sourceKind: 'direct', driverKey: 'custom-oidc',
    runtimeMethods: { main: { driverKey: 'custom-oidc', methodKind: 'corporate-sso', interaction: 'redirect' } } };
  render(<SourceManager integrations={[]} summary={{ ...empty, connections: [connection] }} catalog={[plugin]} onSaved={jest.fn()} />);
  expect(screen.getByText('已支持')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Company login的更多操作' }));
  expect(await screen.findByRole('menuitem', { name: '暂停新登录' })).toBeInTheDocument();
  expect(screen.getByText('方式 ID：company-login')).toBeInTheDocument();
});

test('source rows use platform binding facts for publication and change the action after unpublishing', () => {
  const connection = { connectionId: 'c1', connectionKey: 'apple-id' };
  const method = { methodKey: 'apple', displayName: 'Apple', connectionId: 'c1', connectionKey: 'apple-id',
    supported: true, localEnabled: true, interaction: 'redirect', check: { configuration: 'passed', signIn: 'pending' }, realms: [] };
  const source = { sourceType: 'integration', sourceKey: 'supplier', name: 'Supplier', enabled: true };
  const props = { source, directoryState: { methods: [method], reload: jest.fn(), loading: false }, onSaved: jest.fn() };
  const summary = { ...empty, connections: [connection], bindings: [
    { realmConnectionId: 'b1', realmId: 'r1', connectionId: 'c1', enabled: true },
    { realmConnectionId: 'b2', realmId: 'r2', connectionId: 'c1', enabled: true },
  ] };
  const { rerender } = render(<MethodPanel {...props} summary={summary} />);
  expect(screen.getByText('已发布 · 2 个项目')).toBeInTheDocument();
  expect(screen.getByText('商城、内容站')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '管理发布' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: '发布到项目' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '撤销会话' })).not.toBeInTheDocument();
  rerender(<MethodPanel {...props} summary={{ ...summary, bindings: summary.bindings.map(binding => ({ ...binding, enabled: false })) }} />);
  expect(screen.getByText('未发布')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '发布到项目' })).toBeEnabled();
});

test('published projects open on their existing binding and only save changed display fields', async () => {
  const connection = { connectionId: 'c1', connectionKey: 'apple-id', displayName: 'Apple', enabled: true, check: { configuration: 'passed' } };
  const summary = { ...empty, connections: [connection], bindings: [{ realmConnectionId: 'b1', realmId: 'r2', connectionId: 'c1', enabled: true,
    displayOrder: 7, bindingConfig: { displayName: 'Apple · 内容站' } }] };
  authConsoleApi.updateBinding.mockResolvedValue(ok({}));
  render(<PublishDrawer connection={connection} summary={summary} onSaved={jest.fn()} onClose={jest.fn()} />);
  await screen.findByText('此项目已发布');
  expect(screen.getByRole('button', { name: '保存展示' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '发布', exact: true })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('前台按钮名称'), { target: { value: 'Apple · 内容账户' } });
  fireEvent.click(screen.getByRole('button', { name: '保存展示' }));
  await waitFor(() => expect(authConsoleApi.updateBinding).toHaveBeenCalledWith('content', 'apple-id', {
    displayOrder: 7, bindingConfig: { displayName: 'Apple · 内容账户' },
  }));
  expect(authConsoleApi.bindConnection).not.toHaveBeenCalled();
});

test('a paused published method can still be managed and unpublished without revoking sessions', async () => {
  const connection = { connectionId: 'c1', connectionKey: 'apple-id', displayName: 'Apple', methodKind: 'apple', enabled: false,
    check: { configuration: 'failed', reasonCode: 'Auth connection is disabled or archived' } };
  const summary = { ...empty, connections: [connection], bindings: [{ realmConnectionId: 'b1', realmId: 'r1', connectionId: 'c1', enabled: true,
    displayOrder: 0, bindingConfig: { displayName: 'Apple' } }] };
  authConsoleApi.updateBinding.mockResolvedValue(ok({}));
  render(<ProjectLogin summary={summary} integrations={[]} onSaved={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '管理发布' }));
  await screen.findByText('此项目已发布');
  fireEvent.click(screen.getByRole('button', { name: '取消此项目发布' }));
  await waitFor(() => expect(authConsoleApi.updateBinding).toHaveBeenCalledWith('shop', 'apple-id', { enabled: false, sessionAction: 'pause' }));
});

test('method secondary actions distinguish pause from explicit session termination and remain permission gated', async () => {
  const connection = { connectionId: 'c1', connectionKey: 'apple-id' };
  const method = { methodKey: 'apple', displayName: 'Apple', connectionId: 'c1', connectionKey: 'apple-id', supported: true,
    localEnabled: true, check: { configuration: 'passed' }, interaction: 'redirect' };
  const props = { source: { sourceType: 'integration', sourceKey: 'supplier', name: 'Supplier', enabled: true },
    summary: { ...empty, connections: [connection] }, directoryState: { methods: [method], reload: jest.fn(), loading: false }, onSaved: jest.fn() };
  authConsoleApi.setConnectionStatus.mockResolvedValue(ok({}));
  const { rerender } = render(<MethodPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Apple的更多操作' }));
  expect(await screen.findByText('停用并结束已有会话')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('menuitem', { name: '暂停新登录' }));
  expect(authConsoleApi.setConnectionStatus).toHaveBeenCalledWith('apple-id', false, 'pause');
  hasPerm.mockReturnValue(false);
  rerender(<MethodPanel {...props} />);
  expect(screen.getByRole('button', { name: 'Apple的更多操作' })).toBeDisabled();
});
