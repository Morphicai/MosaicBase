import { authConsoleApi } from '../../apis/auth';

const mockAxiosRequest = jest.fn();

jest.mock('axios', () => ({
  create: jest.fn(({ transformResponse }) => ({
    request: async (config) => { mockAxiosRequest(config); return ({
      status: 201,
      data: transformResponse[0](JSON.stringify({
        code: 200,
        data: { accessToken: 'Bearer sensitive-test-access-token', clientSecret: 'sensitive-test-response-secret' },
      })),
    }); },
  })),
}));
jest.mock('../../apis/user', () => ({ refreshToken: jest.fn() }));

test('Auth Console sends a new Secret while logs contain only request and response metadata', async () => {
  const printed = [];
  const log = jest.spyOn(console, 'log').mockImplementation((...items) => printed.push(items));
  const error = jest.spyOn(console, 'error').mockImplementation((...items) => printed.push(items));
  try {
    const response = await authConsoleApi.updateConnectionConfiguration('auth0-main', {
      publicConfig: { issuer: 'https://issuer.example/', clientId: 'public-id', redirectUri: 'http://localhost:8084/api/auth/callback' },
      runtimeSecret: { clientSecret: 'sensitive-test-request-secret' },
    });
    expect(response.success).toBe(true);
    expect(mockAxiosRequest).toHaveBeenCalledWith(expect.objectContaining({
      url: '/auth/control/connections/auth0-main/configuration',
      data: expect.objectContaining({ runtimeSecret: { clientSecret: 'sensitive-test-request-secret' } }),
    }));
    const output = JSON.stringify(printed);
    for (const secret of ['sensitive-test-request-secret', 'sensitive-test-response-secret', 'sensitive-test-access-token']) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('/auth/control/connections/auth0-main/configuration');
  } finally {
    log.mockRestore();
    error.mockRestore();
    window.localStorage.clear();
  }
});
