import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import ProviderSettingsPanel from './ProviderSettingsPanel';
import { providerPanels } from './panel-registry';
import { authConsoleApi } from '../../../apis/auth';

jest.mock('../../../apis/auth', () => ({ authConsoleApi: { managementSettings: jest.fn(), previewSettings: jest.fn(), updateSettings: jest.fn(), refreshIntegration: jest.fn() } }));
jest.mock('../../../theme/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }));
providerPanels.register('fixture', 'fixture-panel', ({ integration, onSubmit, onDirtyChange }) => <div>
  <span>Fixture {integration.integrationKey}</span>
  <button onClick={() => { onDirtyChange(true); onSubmit('google.configure', { enabled: true, secret: 'typed-secret' }); }}>Fixture preview</button>
</div>);
const source = { sourceKey: 'source-a', name: '来源 A', providerKind: 'fixture', publicConfig: { projectRef: 'abcdefghijklmnopqrst' } };
const descriptor = { panelKey: 'fixture-panel' };
const ok = data => ({ success: true, data });
const view = { status: 'ready', revision: 'a'.repeat(64), observedAt: '2026-10-02T00:00:00Z', values: {}, operations: [], dashboardUrl: 'https://supabase.com/dashboard/project/abcdefghijklmnopqrst/auth/providers' };
beforeAll(() => { window.matchMedia = () => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() }); });
beforeEach(() => {
  jest.clearAllMocks(); authConsoleApi.managementSettings.mockResolvedValue(ok(view));
  authConsoleApi.previewSettings.mockResolvedValue(ok({ changes: [{ field: 'googleEnabled', before: false, after: true }] }));
  authConsoleApi.updateSettings.mockResolvedValue(ok({ status: 'verified', operationId: 'op-1' }));
});
test('custom component uses fixed source API, confirmation hides secret and parent refreshes after verification', async () => {
  const onSaved = jest.fn(); const onDirtyChange = jest.fn();
  render(<ProviderSettingsPanel source={source} descriptor={descriptor} onSaved={onSaved} onDirtyChange={onDirtyChange} />);
  fireEvent.click(await screen.findByText('Fixture preview'));
  await screen.findByText('确认上游配置修改');
  expect(authConsoleApi.previewSettings).toHaveBeenCalledWith('source-a', { operationKey: 'google.configure', input: { enabled: true, secret: 'typed-secret' }, expectedRevision: view.revision });
  expect(screen.queryByText('typed-secret')).not.toBeInTheDocument();
  expect(authConsoleApi.updateSettings).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存并验证' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(authConsoleApi.managementSettings.mock.calls.length).toBeGreaterThan(1);
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});
test('an external dashboard is a safe navigation and does not mark a source verified', async () => {
  const onSaved = jest.fn();
  render(<ProviderSettingsPanel source={source} descriptor={descriptor} onSaved={onSaved} onDirtyChange={jest.fn()} />);
  const link = await screen.findByRole('link', { name: '前往供应商后台配置' });
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(link).toHaveAttribute('target', '_blank');
  expect(authConsoleApi.updateSettings).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});
test('scope failure offers reauthorization and no edit operation', async () => {
  authConsoleApi.managementSettings.mockResolvedValue(ok({ ...view, status: 'unavailable', reasonCode: 'scope_insufficient', values: null }));
  const reconnect = jest.fn();
  render(<ProviderSettingsPanel source={source} descriptor={descriptor} onSaved={jest.fn()} onDirtyChange={jest.fn()} requestReauthorization={reconnect} />);
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }));
  expect(reconnect).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Fixture preview')).not.toBeInTheDocument();
});
test('switching source discards late results from an unmounted component', async () => {
  let resolve;
  authConsoleApi.managementSettings.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const props = { descriptor, onSaved: jest.fn(), onDirtyChange: jest.fn() };
  const { rerender } = render(<ProviderSettingsPanel key="source-a" source={source} {...props} />);
  rerender(<ProviderSettingsPanel key="source-b" source={{ ...source, sourceKey: 'source-b', name: '来源 B' }} {...props} />);
  await screen.findByText('Fixture source-b');
  resolve(ok({ ...view, values: { original: true } }));
  await waitFor(() => expect(screen.queryByText('Fixture source-a')).not.toBeInTheDocument());
});

const supabaseSource = { ...source, providerKind: 'supabase', publicConfig: { ...source.publicConfig, projectUrl: 'https://abcdefghijklmnopqrst.supabase.co', redirectUri: 'http://localhost:8084/api/auth/callback' } };
const runtimeView = { ...view, values: { runtimeCredentialConfigured: false, googleEnabled: true, googleClientId: 'fixture.apps.googleusercontent.com', googleSecretConfigured: true, redirects: [] },
  operations: [{ key: 'runtime.prepare', availability: 'unknown' }] };
test('Supabase runtime preparation previews without a browser key, saves only after confirmation and refreshes the parent', async () => {
  authConsoleApi.managementSettings.mockResolvedValueOnce(ok(runtimeView)).mockResolvedValue(ok({ ...runtimeView, values: { ...runtimeView.values, runtimeCredentialConfigured: true } }));
  authConsoleApi.previewSettings.mockResolvedValue(ok({ changes: [{ field: 'runtimeCredentialConfigured', before: false, after: true }] }));
  const onSaved = jest.fn();
  render(<ProviderSettingsPanel source={supabaseSource} descriptor={{ panelKey: 'supabase-auth' }} onSaved={onSaved} onDirtyChange={jest.fn()} />);
  fireEvent.click(await screen.findByTestId('runtime-prepare'));
  await screen.findByText('确认上游配置修改');
  expect(authConsoleApi.previewSettings).toHaveBeenCalledWith('source-a', { operationKey: 'runtime.prepare', input: {}, expectedRevision: view.revision });
  expect(authConsoleApi.updateSettings).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存并验证' }));
  await screen.findByText('运行凭据已准备并加密保存');
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('runtime-prepare')).not.toBeInTheDocument();
});
test('Supabase creation denial exposes the exact write scope and a reauthorization action', async () => {
  authConsoleApi.managementSettings.mockResolvedValue(ok(runtimeView));
  authConsoleApi.updateSettings.mockResolvedValue(ok({ status: 'rejected', reasonCode: 'scope_insufficient', requiredScope: 'secrets:write' }));
  const reconnect = jest.fn();
  render(<ProviderSettingsPanel source={supabaseSource} descriptor={{ panelKey: 'supabase-auth' }} onSaved={jest.fn()} onDirtyChange={jest.fn()} requestReauthorization={reconnect} />);
  fireEvent.click(await screen.findByTestId('runtime-prepare'));
  await screen.findByText('确认上游配置修改');
  fireEvent.click(screen.getByRole('button', { name: '保存并验证' }));
  await screen.findByText('自动创建 Publishable Key 需要 Secrets Write');
  fireEvent.click(screen.getByRole('button', { name: '重新授权' }));
  expect(reconnect).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('runtime-prepare')).toBeInTheDocument();
});
