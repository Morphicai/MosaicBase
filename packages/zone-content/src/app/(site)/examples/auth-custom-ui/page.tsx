'use client';
import { lazy, useState } from 'react';
import { AuthPanel, AuthProvider, useAuth, createLoginUiRegistry } from '@mosaic-base/auth-ui';
import type { AuthAppearance } from '@mosaic-base/auth-ui';
import { ExampleLogin } from '../../../../../../../examples/auth-provider-custom-ui/ExampleLogin';
import { RenderingFailureExample } from '../../../../../../../examples/auth-provider-custom-ui/RenderingFailureExample';

const loginUi = createLoginUiRegistry();
loginUi.register('example-login', ExampleLogin);
loginUi.register('example-lazy', lazy(() => import('../../../../../../../examples/auth-provider-custom-ui/ExampleLogin').then(module => ({ default: module.ExampleLogin }))));
loginUi.register('example-rendering-failure', RenderingFailureExample);
/** Developer example: supplier UI is registered locally; methods still come from the real Realm API. */
export default function AuthUiExamplePage() {
  const { client } = useAuth();
  const [theme, setTheme] = useState<NonNullable<AuthAppearance['theme']>>('light');
  const [variant, setVariant] = useState<NonNullable<AuthAppearance['variant']>>('card');
  return <main className="min-h-screen px-4 py-14" style={theme === 'dark' ? { background: '#151c28', color: '#edf1f7' } : undefined}>
    <div className="mx-auto mb-8 flex max-w-[420px] flex-wrap gap-4">
      <label>Preview theme <select value={theme} onChange={event => setTheme(event.target.value as typeof theme)}><option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option></select></label>
      <label>Preview layout <select value={variant} onChange={event => setVariant(event.target.value as typeof variant)}><option value="card">Card</option><option value="embedded">Embedded</option></select></label>
    </div>
    <AuthProvider realmKey="default-client" client={client} loginUi={loginUi}>
      <AuthPanel title="Authentication extension example" appearance={{ theme, variant }} />
    </AuthProvider>
  </main>;
}
