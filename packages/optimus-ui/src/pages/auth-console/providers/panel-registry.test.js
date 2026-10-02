import { createPanelRegistry, safeDashboardUrl } from './panel-registry';

test('registers independent Provider components and rejects duplicate/malformed identities', () => {
  const registry = createPanelRegistry();
  const fixture = () => null;
  registry.register('fixture', 'settings', fixture);
  expect(registry.get('fixture', 'settings')).toBe(fixture);
  expect(registry.get('other', 'settings')).toBeNull();
  expect(() => registry.register('fixture', 'settings', fixture)).toThrow('重复');
  expect(() => registry.register('../fixture', 'settings', fixture)).toThrow();
});
test('rejects dashboard URLs with authentication material or unsafe schemes', () => {
  expect(safeDashboardUrl('https://supabase.com/dashboard/project/fixture/auth/providers')).toContain('/auth/providers');
  for (const value of ['javascript:alert(1)', 'https://user:pass@example.com', 'https://supabase.com/?token=private', 'https://supabase.com/#secret']) expect(safeDashboardUrl(value)).toBeNull();
});
