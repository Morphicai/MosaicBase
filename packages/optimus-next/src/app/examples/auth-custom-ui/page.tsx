'use client';
import { AuthPanel, AuthProvider, createLoginUiRegistry } from '@optimus/auth-ui';
import { ExampleLogin } from '../../../../../../examples/auth-provider-custom-ui/ExampleLogin';

const loginUi = createLoginUiRegistry();
loginUi.register('example-login', ExampleLogin);
/** Developer example: supplier UI is registered locally; methods still come from the real Realm API. */
export default function AuthUiExamplePage() {
  return <main className="min-h-screen px-4 py-14">
    <AuthProvider realmKey="default-client" apiBaseUrl="/api" loginUi={loginUi}>
      <AuthPanel title="Authentication extension example" />
    </AuthProvider>
  </main>;
}
