import { runtimeCredentialMessage } from './runtime-credential-message';

test('creation permission directs reauthorization instead of manual key copying', () => {
  const message = runtimeCredentialMessage('scope_insufficient', 'secrets:write');
  expect(message).toContain('Secrets Write');
  expect(message).toContain('重新授权');
  expect(message).toContain('自动创建和保存');
  expect(message).not.toContain('Secrets Read');
});
test('scope rejection, expired grants and unknown failures have different guidance', () => {
  expect(runtimeCredentialMessage('scope_insufficient')).toContain('权限不足');
  expect(runtimeCredentialMessage('reauthorization_required')).toContain('已失效');
  expect(runtimeCredentialMessage('provider_management_unavailable')).not.toContain('权限不足');
  expect(runtimeCredentialMessage('provider_management_unavailable')).toContain('自动准备运行凭据');
});
