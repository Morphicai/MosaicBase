import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Form } from 'antd';
import BetterAuthConnect from './BetterAuthConnect';
import { authConsoleApi } from '../../../apis/auth';
jest.mock('../../../apis/auth', () => ({ authConsoleApi: { providerSettings: jest.fn(), saveProviderSettings: jest.fn() } }));
jest.mock('../../../shared/components/PermButton', () => ({ __esModule: true, default: ({ code, what, loading, children, ...props }) => <button type="button" {...props}>{children}</button> }));
jest.mock('../SourceFields', () => () => <p>Broker connection fields</p>);
const source = { sourceKey: 'better-auth-default', providerKind: 'better-auth' }, onChanged = jest.fn();
const google = { methodKey: 'google', name: 'Google', enabled: true, ready: true, clientId: 'saved-client', clientSecretConfigured: true, callbackUrl: 'http://localhost:8106/api/auth/callback/google', fields: [{ key: 'clientId', label: 'Client ID', type: 'string' }, { key: 'clientSecret', label: 'Client Secret', type: 'secret' }] };
const snapshot = { revision: '3', values: { methods: [google] } };
beforeAll(() => { window.matchMedia = () => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() }); });
beforeEach(() => { jest.clearAllMocks(); authConsoleApi.providerSettings.mockResolvedValue({ success: true, data: snapshot }); authConsoleApi.saveProviderSettings.mockResolvedValue({ success: true, data: { ...snapshot, revision: '4' } }); });
function view() { return render(<Form><BetterAuthConnect source={source} onChanged={onChanged} /></Form>); }
test('management shows stored credential status without returning its value and sends a versioned update', async () => {
  view(); fireEvent.mouseDown(await screen.findByRole('combobox', { name: '配置 Better Auth 登录方式' }));
  fireEvent.click(await screen.findByText('Google · 已开启', { selector: '.ant-select-item-option-content' }));
  const secret = await screen.findByLabelText('Client Secret'); expect(secret).toHaveValue('');
  expect(screen.getByLabelText('Client ID')).toHaveValue('saved-client');
  expect(screen.getByText(google.callbackUrl)).toBeInTheDocument();
  fireEvent.change(secret, { target: { value: 'replacement-test-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '保存登录方式' }));
  await waitFor(() => expect(authConsoleApi.saveProviderSettings).toHaveBeenCalledWith(source.sourceKey, { operationKey: 'configure', expectedRevision: '3', input: { key: 'google', values: { enabled: true, clientId: 'saved-client', clientSecret: 'replacement-test-secret' } } }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled()); expect(screen.getByLabelText('Client Secret')).toHaveValue('');
});
test('a missing management grant leaves the existing Broker connection editor available', async () => {
  authConsoleApi.providerSettings.mockResolvedValue({ success: false, msg: '请配置专用管理凭据' });
  view(); expect(await screen.findByText('供应商设置未完成')).toBeInTheDocument(); expect(screen.getByText('Broker connection fields')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '保存登录方式' })).not.toBeInTheDocument();
});

test('delivery and Apple fields are rendered from supplier schema and changing selection clears private input', async () => {
  const delivery = { methodKey: 'delivery-mail', category: 'delivery', name: '邮件发送（SMTP）', enabled: false, ready: false, port: 587,
    fields: [{ key: 'port', label: 'SMTP 端口', type: 'number' }, { key: 'smtpPass', label: 'SMTP 密码', type: 'secret' }] };
  const apple = { methodKey: 'apple', name: 'Apple', enabled: false, ready: false, privateKeyConfigured: true, fields: [{ key: 'privateKey', label: 'Apple 私钥 (.p8)', type: 'secret', multiline: true }] };
  authConsoleApi.providerSettings.mockResolvedValue({ success: true, data: { ...snapshot, values: { methods: [google, apple], delivery: [delivery] } } });
  view();
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: '配置 Better Auth 登录方式' }));
  fireEvent.click(await screen.findByText('Apple · 未开启', { selector: '.ant-select-item-option-content' }));
  const key = await screen.findByLabelText('Apple 私钥 (.p8)'); expect(key.tagName).toBe('TEXTAREA'); expect(key).toHaveValue('');
  fireEvent.change(key, { target: { value: 'unsaved-fixture-key' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '配置 Better Auth 登录方式' }));
  fireEvent.click(await screen.findByText('邮件发送（SMTP） · 未开启', { selector: '.ant-select-item-option-content' }));
  expect(await screen.findByLabelText('SMTP 端口')).toHaveValue('587');
  expect(screen.getByLabelText('SMTP 密码')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: '保存发送通道' }));
  await waitFor(() => expect(authConsoleApi.saveProviderSettings).toHaveBeenCalledWith(source.sourceKey, { operationKey: 'configure', expectedRevision: '3', input: { key: 'delivery-mail', values: { enabled: false, port: 587 } } }));
  expect(JSON.stringify(authConsoleApi.saveProviderSettings.mock.calls)).not.toContain('unsaved-fixture-key');
});
