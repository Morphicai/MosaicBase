import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AuthConsole from './index';
import { authConsoleApi } from '../../apis/auth';

jest.mock('../../apis/auth', () => ({
  authConsoleApi: {
    summary: jest.fn(), credentials: jest.fn(), readiness: jest.fn(), onboardingIntegrations: jest.fn(),
    archivedConnections: jest.fn(), testConnections: jest.fn(), onboardingCatalog: jest.fn(),
    updateConnectionConfiguration: jest.fn(),
  },
}));

const callback = 'http://localhost:8084/api/auth/callback';
beforeEach(() => {
  window.matchMedia = jest.fn().mockImplementation((query) => ({
    matches: false, media: query, addListener: jest.fn(), removeListener: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
  }));
  const connection = {
    connectionId: '1', connectionKey: 'auth0-google-edit', driverKey: 'generic-oidc', methodKind: 'google',
    enabled: true, credentialRef: 'authcred_auth0', credentialVersion: 3, readiness: { ready: true },
    publicConfig: { issuer: 'https://tenant.us.auth0.com/',
      discoveryUrl: 'https://tenant.us.auth0.com/.well-known/openid-configuration',
      clientId: 'auth0-app', redirectUri: callback, connection: 'google-oauth2', scope: 'openid profile email' },
  };
  authConsoleApi.summary.mockResolvedValue({ success: true, data: {
    identityDomains: [], realms: [], connections: [connection], bindings: [],
  } });
  authConsoleApi.credentials.mockResolvedValue({ success: true, data: [] });
  authConsoleApi.readiness.mockResolvedValue({ success: true, data: null });
  authConsoleApi.onboardingIntegrations.mockResolvedValue({ success: true, data: [] });
  authConsoleApi.archivedConnections.mockResolvedValue({ success: true, data: [] });
  authConsoleApi.testConnections.mockResolvedValue({ success: true, data: [] });
  authConsoleApi.onboardingCatalog.mockResolvedValue({ success: true, data: [] });
  authConsoleApi.updateConnectionConfiguration.mockResolvedValue({ success: true, data: { connectionKey: 'auth0-google-edit' } });
});

test('admin editor keeps an Auth0 Google Social Connection on Auth0 when saving an Application ID', async () => {
  render(<AuthConsole />);
  const key = await screen.findByText('auth0-google-edit');
  const row = key.closest('tr');
  expect(row).toBeTruthy();
  expect(within(row).getByText('Google（Auth0 Social）')).toBeInTheDocument();
  const edit = [...row.querySelectorAll('button')].find((button) => button.textContent.replace(/\s/g, '') === '编辑');
  expect(edit).toBeTruthy();
  fireEvent.click(edit);
  expect(await screen.findByText('Auth0 Google Social')).toBeInTheDocument();
  const clientId = screen.getByLabelText('登录 Application Client ID');
  await waitFor(() => expect(clientId).toHaveValue('auth0-app'));
  fireEvent.change(clientId, { target: { value: 'edited-auth0-app' } });
  fireEvent.click(screen.getByRole('button', { name: '保存 Connection 配置' }));
  await waitFor(() => expect(authConsoleApi.updateConnectionConfiguration).toHaveBeenCalled());
  const [connectionKey, payload] = authConsoleApi.updateConnectionConfiguration.mock.calls[0];
  expect(connectionKey).toBe('auth0-google-edit');
  expect(payload.publicConfig).toMatchObject({ issuer: 'https://tenant.us.auth0.com/',
    connection: 'google-oauth2', scope: 'openid profile email', clientId: 'edited-auth0-app', redirectUri: callback });
  expect(payload).not.toHaveProperty('runtimeSecret');
});
