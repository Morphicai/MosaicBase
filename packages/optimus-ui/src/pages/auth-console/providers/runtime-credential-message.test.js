import { runtimeCredentialMessage } from './runtime-credential-message';

test('a project with no Publishable Key gets key creation guidance, not an authorization warning', () => {
  expect(runtimeCredentialMessage('publishable_key_missing')).toContain('还没有 Publishable Key');
  expect(runtimeCredentialMessage('publishable_key_missing')).not.toContain('Secrets Read');
});
test('scope rejection, expired grants and unknown failures have different guidance', () => {
  expect(runtimeCredentialMessage('scope_insufficient')).toContain('权限不足');
  expect(runtimeCredentialMessage('reauthorization_required')).toContain('已失效');
  expect(runtimeCredentialMessage('provider_management_unavailable')).not.toContain('权限不足');
});
