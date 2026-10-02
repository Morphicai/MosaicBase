import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import SourceManager, { MethodPanel } from './SourceManager';
import ProjectLogin from './ProjectLogin';
import { authConsoleApi } from '../../apis/auth';

jest.mock('../../apis/auth', () => ({ authConsoleApi: {
  createSource: jest.fn(), configureSource: jest.fn(), integrationMethods: jest.fn(), summary: jest.fn(), checkConnection: jest.fn(),
  importIntegrationMethod: jest.fn(), bindConnection: jest.fn(), updateBinding: jest.fn(), beginTrial: jest.fn(),
  startSupabaseOAuth: jest.fn(), sourceChecks: jest.fn(),
  deleteIntegration: jest.fn(),
} }));
jest.mock('../../theme/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }));
jest.mock('../../shared/components/PermButton', () => ({ __esModule: true, default: ({ children, code, what, confirm, loading, danger, ...props }) => <button {...props} onClick={confirm ? () => { if (globalThis.confirm(confirm.title)) return confirm.onConfirm(); } : props.onClick}>{children}</button> }));

beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() });
});
beforeEach(() => jest.clearAllMocks());
const ok = data => ({ success: true, data });
const realms = [{ realmId: 'r1', realmKey: 'shop', name: '商城' }, { realmId: 'r2', realmKey: 'content', name: '内容站' }];
const empty = { realms, connections: [], bindings: [], identityDomains: [] };
const catalog = [{ providerKind: 'supabase', displayName: 'Supabase', sourceKind: 'integration',
  sourcePublicFields: [{ key: 'projectUrl', label: '项目地址', type: 'url', required: true },
    { key: 'redirectUri', label: '平台回调地址', type: 'url', required: true, readOnly: true, defaultValue: 'http://localhost:8084/api/auth/callback' }],
  runtimeSecretFields: [{ key: 'publishableKey', label: 'Supabase Publishable Key', type: 'secret', required: true }],
  provisioningCredentialFields: [],
}];

async function select(label, option) {
  fireEvent.mouseDown(screen.getByLabelText(label));
  fireEvent.click(await screen.findByText(option, { selector: '.ant-select-item-option-content' }));
}

test('source wizard derives the form from the adapter, saves once, clears secret fields and edits the existing source without recreating it', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-generated', displayName: '产品账号', credentialRef: 'authcred_fixture', enabled: true };
  authConsoleApi.createSource.mockResolvedValue(ok({ sourceType: 'integration', sourceKey: saved.integrationKey, source: saved }));
  authConsoleApi.configureSource.mockResolvedValue(ok({ ...saved, displayName: '更新名称' }));
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  render(<SourceManager integrations={[]} summary={empty} catalog={catalog} onSaved={jest.fn(async () => {})} />);
  fireEvent.click(screen.getByRole('button', { name: '手动接入来源' }));
  await select('认证来源类型', 'Supabase');
  fireEvent.change(screen.getByLabelText('来源名称'), { target: { value: '产品账号' } });
  fireEvent.click(screen.getByRole('button', { name: '填写连接配置' }));
  await screen.findByLabelText('项目地址');
  expect(screen.queryByLabelText('Issuer')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('JWKS URL')).not.toBeInTheDocument();
  expect(screen.getByLabelText('平台回调地址')).toHaveValue('http://localhost:8084/api/auth/callback');
  fireEvent.change(screen.getByLabelText('项目地址'), { target: { value: 'https://project.supabase.co' } });
  fireEvent.change(screen.getByLabelText('Supabase Publishable Key'), { target: { value: 'fixture-key' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并选择登录方式' }));
  await screen.findByRole('button', { name: '保存，稍后发布' });
  expect(authConsoleApi.createSource).toHaveBeenCalledWith(expect.objectContaining({ displayName: '产品账号', providerKind: 'supabase', values: {
    projectUrl: 'https://project.supabase.co', redirectUri: 'http://localhost:8084/api/auth/callback', publishableKey: 'fixture-key',
  } }));
  expect(authConsoleApi.bindConnection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '编辑连接配置' }));
  await screen.findByLabelText('Supabase Publishable Key');
  expect(screen.getByLabelText('Supabase Publishable Key')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('来源名称'), { target: { value: '更新名称' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并选择登录方式' }));
  await waitFor(() => expect(authConsoleApi.configureSource).toHaveBeenCalled());
  expect(authConsoleApi.createSource).toHaveBeenCalledTimes(1);
  expect(authConsoleApi.configureSource.mock.calls[0].slice(0, 2)).toEqual(['integration', 'supabase-generated']);
  expect(authConsoleApi.configureSource.mock.calls[0][2].values.publishableKey).toBeUndefined();
});

test('project publishing retains both Google paths, reuses the exact selected connection and supports another project without importing credentials again', async () => {
  const connections = [
    { connectionId: 'c1', connectionKey: 'auth0-google', integrationId: 'i1', displayName: 'Google', methodKind: 'google', enabled: true, check: { signIn: 'passed' } },
    { connectionId: 'c2', connectionKey: 'supabase-google', integrationId: 'i2', displayName: 'Google', methodKind: 'google', enabled: true, check: { signIn: 'passed' } },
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
});

test('an unverified path displays the next action and cannot be published', async () => {
  const connection = { connectionId: 'c1', connectionKey: 'pending-google', displayName: 'Google', methodKind: 'google', enabled: true, check: { signIn: 'pending', reasonCode: 'method_trial_required' } };
  render(<ProjectLogin summary={{ ...empty, connections: [connection] }} integrations={[]} onSaved={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '发布到项目' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByRole('button', { name: '发布', exact: true })).toBeDisabled();
  expect(within(drawer).getByText('还需要完成试登录')).toBeInTheDocument();
  expect(within(drawer).queryByText('method_trial_required')).not.toBeInTheDocument();
});

test('reconnects the selected Supabase source while the new-connection action has no target', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-existing', providerKind: 'supabase', displayName: '原来源', enabled: true,
    publicConfig: { projectRef: 'abcdefghijklmnopqrst', projectUrl: 'https://abcdefghijklmnopqrst.supabase.co' } };
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  authConsoleApi.sourceChecks.mockResolvedValue(ok({ authentications: [] }));
  // A start failure stops navigation so this test can inspect the outgoing target.
  authConsoleApi.startSupabaseOAuth.mockResolvedValue({ success: false, msg: 'fixture unavailable' });
  render(<SourceManager integrations={[saved]} summary={empty} catalog={catalog} onSaved={jest.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '连接配置' }));
  fireEvent.click(await screen.findByRole('button', { name: '重新授权 Supabase' }));
  await waitFor(() => expect(authConsoleApi.startSupabaseOAuth).toHaveBeenCalledWith('supabase-existing'));
  fireEvent.click(screen.getByRole('button', { name: '连接 Supabase' }));
  await waitFor(() => expect(authConsoleApi.startSupabaseOAuth).toHaveBeenLastCalledWith(undefined));
  expect(authConsoleApi.createSource).not.toHaveBeenCalled();
});

test('deletion requires confirmation, targets the selected provider and refreshes only after success', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-delete', providerKind: 'supabase', displayName: '测试来源', enabled: true };
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  authConsoleApi.deleteIntegration.mockResolvedValue(ok({ deleted: true }));
  const onSaved = jest.fn();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<SourceManager integrations={[saved]} summary={empty} catalog={catalog} onSaved={onSaved} />);
  fireEvent.click(screen.getByRole('button', { name: '删除来源' }));
  expect(authConsoleApi.deleteIntegration).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '删除来源' }));
  await waitFor(() => expect(authConsoleApi.deleteIntegration).toHaveBeenCalledWith('supabase-delete'));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  confirm.mockRestore();
});

test('a source with associated users is retained and its deletion reason is displayed', async () => {
  const saved = { integrationId: 'i1', integrationKey: 'supabase-used', providerKind: 'supabase', displayName: '使用中的来源', enabled: true };
  authConsoleApi.integrationMethods.mockResolvedValue(ok({ integration: saved, methods: [] }));
  authConsoleApi.deleteIntegration.mockResolvedValue({ success: false, msg: '此来源已关联用户身份或用户会话，不能删除。' });
  const onSaved = jest.fn(); const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  render(<SourceManager integrations={[saved]} summary={empty} catalog={catalog} onSaved={onSaved} />);
  fireEvent.click(screen.getByRole('button', { name: '删除来源' }));
  await screen.findByText('此来源已关联用户身份或用户会话，不能删除。');
  expect(onSaved).not.toHaveBeenCalled();
  expect(screen.getAllByText('使用中的来源').length).toBeGreaterThan(0);
  confirm.mockRestore();
});

test('an imported draft missing its runtime key offers configuration and cannot be tried or published', async () => {
  const configure = jest.fn();
  const source = { sourceType: 'integration', sourceKey: 'supabase-missing-key', providerKind: 'supabase', name: 'Supabase', enabled: true };
  const method = { methodKey: 'google', kind: 'google', displayName: 'Google', supported: true, upstreamState: 'enabled', connectionKey: 'google-draft', localEnabled: true,
    check: { configuration: 'failed', signIn: 'unavailable', reasonCode: 'runtime_publishable_key_missing' }, realms: [] };
  render(<MethodPanel source={source} summary={{ ...empty, connections: [{ connectionKey: 'google-draft' }] }} directoryState={{ directory: { integration: { syncStatus: 'discovered' }, methods: [method] }, methods: [method], reload: jest.fn(), loading: false }} onSaved={jest.fn()} onConfigure={configure} />);
  expect(screen.getByText('配置未完成')).toBeInTheDocument();
  expect(screen.getByText('请补充 Supabase Publishable Key。')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '试登录' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '发布到项目' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '补充连接配置' }));
  expect(configure).toHaveBeenCalledTimes(1);
});

test('an OAuth-managed draft guides to automatic preparation without opening the manual key form', () => {
  const configure = jest.fn(), prepare = jest.fn();
  const source = { sourceType: 'integration', sourceKey: 'supabase-oauth', providerKind: 'supabase', name: 'Supabase', enabled: true, provisioningCredentialRef: 'grant-ref' };
  const method = { methodKey: 'google', kind: 'google', displayName: 'Google', supported: true, upstreamState: 'enabled', connectionKey: 'google-draft', localEnabled: true,
    check: { configuration: 'failed', signIn: 'unavailable', reasonCode: 'runtime_publishable_key_missing' }, realms: [] };
  render(<MethodPanel source={source} summary={empty} directoryState={{ directory: { integration: { syncStatus: 'discovered' } }, methods: [method], reload: jest.fn() }} onSaved={jest.fn()} onConfigure={configure} onPrepareRuntime={prepare} />);
  fireEvent.click(screen.getByRole('button', { name: '自动准备运行凭据' }));
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(configure).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '补充连接配置' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '试登录' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '发布到项目' })).toBeDisabled();
});

test('a rejected OAuth callback explains the project grant failure without implying it was saved', async () => {
  window.location.hash = '#/auth-console?supabase_oauth_error=oauth_project_not_authorized';
  render(<SourceManager integrations={[]} summary={empty} catalog={catalog} onSaved={jest.fn()} />);
  await screen.findByText('本次授权未包含原来源的 Supabase 项目，请授权该项目后重试。');
  expect(authConsoleApi.configureSource).not.toHaveBeenCalled();
  window.location.hash = '';
});
