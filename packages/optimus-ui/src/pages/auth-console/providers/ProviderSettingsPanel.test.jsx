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
