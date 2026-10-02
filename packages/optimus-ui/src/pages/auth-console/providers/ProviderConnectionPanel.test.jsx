import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import ProviderConnectionPanel from './ProviderConnectionPanel';
import { providerPanels } from './panel-registry';
import { authConsoleApi } from '../../../apis/auth';

jest.mock('../../../apis/auth', () => ({ authConsoleApi: { inspection: jest.fn(), inspect: jest.fn(), configureSource: jest.fn() } }));
jest.mock('../../../shared/components/PermButton', () => ({ __esModule: true, default: ({ code, what, loading, children, ...props }) => <button {...props} type="button">{children}</button> }));
providerPanels.register('fixture', 'fixture-connect', ({ source, api, onChanged }) => <div><span>Fixture {source.sourceKey}</span><button onClick={async () => { await api.save({ clientId: 'app' }); await onChanged(); }}>Plugin save</button></div>);
const source = { sourceType: 'integration', sourceKey: 'source-a', providerKind: 'fixture', name: 'Fixture', publicConfig: {} };
const manifest = { providerKind: 'fixture', admin: { panelKey: 'fixture-connect' }, sourcePublicFields: [], runtimeSecretFields: [] };
const ok = data => ({ success: true, data });
const view = { connectionStatus: 'ready', observedAt: '2026-10-02T00:00:00Z', coverage: { complete: false, description: 'Protocol only' }, issues: [],
  actions: [{ key: 'console', kind: 'open_dashboard', label: 'Configure upstream', url: 'https://console.example/settings' }] };
beforeAll(() => { window.matchMedia = () => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() }); });
beforeEach(() => { jest.clearAllMocks(); authConsoleApi.inspection.mockResolvedValue(ok(view)); authConsoleApi.inspect.mockResolvedValue(ok(view)); authConsoleApi.configureSource.mockResolvedValue(ok({})); });

test('custom plugin APIs are bound to one source and parent refresh reads actual results', async () => {
  const onSaved = jest.fn();
  render(<ProviderConnectionPanel source={source} manifest={manifest} onSaved={onSaved} />);
  fireEvent.click(await screen.findByText('Plugin save'));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(authConsoleApi.configureSource).toHaveBeenCalledWith('integration', 'source-a', { displayName: 'Fixture', values: { clientId: 'app' } });
  expect(authConsoleApi.inspect).toHaveBeenCalledWith('source-a');
  expect(screen.getByText('检查通过，仍需验证登录')).toBeInTheDocument();
});
test('external navigation is safe and cannot mark the method verified or published', async () => {
  const onSaved = jest.fn();
  render(<ProviderConnectionPanel source={source} manifest={manifest} onSaved={onSaved} />);
  const link = await screen.findByRole('link', { name: 'Configure upstream' });
  expect(link).toHaveAttribute('rel', 'noopener noreferrer'); expect(link).toHaveAttribute('target', '_blank');
  expect(onSaved).not.toHaveBeenCalled(); expect(authConsoleApi.configureSource).not.toHaveBeenCalled();
});
test('late inspection of an unmounted source cannot replace the next source', async () => {
  let resolve;
  authConsoleApi.inspection.mockImplementationOnce(() => new Promise(done => resolve = done));
  const props = { manifest, onSaved: jest.fn() };
  const { rerender } = render(<ProviderConnectionPanel key="a" source={source} {...props} />);
  rerender(<ProviderConnectionPanel key="b" source={{ ...source, sourceKey: 'source-b' }} {...props} />);
  await screen.findByText('Fixture source-b');
  resolve(ok({ ...view, coverage: { description: 'old source' } }));
  await waitFor(() => expect(screen.queryByText('old source')).not.toBeInTheDocument());
});
test('missing component preserves inspection and explains the missing deployment', async () => {
  render(<ProviderConnectionPanel source={source} manifest={{ ...manifest, admin: { panelKey: 'missing' } }} onSaved={jest.fn()} />);
  await screen.findByText('Protocol only'); expect(screen.getByText('当前部署缺少供应商接入组件')).toBeInTheDocument();
});
test('stored secret stays empty, a replacement is cleared after save and requires new trial', async () => {
  const configured = { ...source, credentialRef: 'stored', providerKind: 'supabase', publicConfig: { projectUrl: 'https://project.supabase.co' } };
  const schema = { providerKind: 'supabase', admin: { panelKey: 'supabase-connect' }, sourcePublicFields: [{ key: 'projectUrl', label: 'Project', type: 'url', required: true }], runtimeSecretFields: [{ key: 'clientKey', label: 'Public client key', type: 'secret', required: true }] };
  const dirty = jest.fn(), saved = jest.fn();
  render(<ProviderConnectionPanel source={configured} manifest={schema} onSaved={saved} onDirtyChange={dirty} />);
  const input = await screen.findByLabelText('Public client key'); expect(input).toHaveValue('');
  expect(screen.getByLabelText('Project')).toHaveValue('https://project.supabase.co');
  fireEvent.change(input, { target: { value: 'sb_publishable_new' } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: '保存连接并检查' }));
  await waitFor(() => expect(authConsoleApi.configureSource).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(input).toHaveValue(''); expect(dirty).toHaveBeenLastCalledWith(false);
});

test('Supabase shows the state-aware redirect rule without changing the fixed callback field', async () => {
  const callback = 'http://localhost:8084/api/auth/callback';
  const configured = { ...source, providerKind: 'supabase', publicConfig: { projectUrl: 'https://project.supabase.co', redirectUri: callback } };
  const schema = { providerKind: 'supabase', admin: { panelKey: 'supabase-connect' }, runtimeSecretFields: [],
    sourcePublicFields: [{ key: 'redirectUri', label: '平台回调', type: 'url' }] };
  render(<ProviderConnectionPanel source={configured} manifest={schema} onSaved={jest.fn()} />);
  expect(await screen.findByText(callback + '?state=*')).toBeInTheDocument();
  expect(screen.getByLabelText('平台回调')).toHaveValue(callback);
  expect(screen.getByText(/保留现有 Site URL/)).toBeInTheDocument();
  expect(authConsoleApi.configureSource).not.toHaveBeenCalled();
});
