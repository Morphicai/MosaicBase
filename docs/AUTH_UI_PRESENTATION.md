# Auth UI presentation and customization

Implementation lives in `packages/auth-ui` (package `@mosaic-base/auth-ui`); the normative spec is
`openspec/specs/auth-ui-presentation/spec.md`.

## 1. Responsibilities

| Module | Owns |
| --- | --- |
| Adapter | `name`, `slug`, local icon key, optional `logo`, `mode` and form/ui descriptions; controls the authentication steps |
| API | Validates public metadata and publishes an independent `connectionKey`; the public catalog carries no credentials |
| SDK | Passes public descriptions and authentication calls through untouched; it picks no image and runs no React/DOM code |
| Auth UI | Method selection, logo resolution, theme, the shared content area of one panel, and the transaction hand-off |
| Custom component | Its own layout, input, waiting, retry and provider steps; hands the completion ticket to the platform for verification |

Logos, slugs and names are presentation only — they are never proof of identity. The project logo
comes from the `slots.header` slot and is separate from login-method logos.

## 2. Login-method logos

```ts
{
  connectionKey: 'company-google', // the published path actually used to start authentication
  slug: 'google',                  // cross-provider login method id
  name: 'Google · Company',
  icon: 'google',                  // a local icon key, not a URL
  logo: {                          // optional; owned by the adapter
    url: 'https://assets.example/google.svg',
    darkUrl: 'https://assets.example/google-dark.svg',
  },
  mode: 'redirect',
}
```

Resolution order: the application's `renderMethodIcon` → the adapter's logo → the standard slug
icon → the local icon key → a generic icon.

Static SVGs exist for common social brands, email, phone, username/password and passkeys.
Google and Microsoft render in colour; other monochrome brands follow the text colour. Several
paths sharing one slug are shown separately — `connectionKey` values are never merged. An unknown
slug can still use a provider image or an application override.

Public logos accept HTTPS and root-relative image paths only. They never accept user information,
query/fragment components, protocol-relative addresses, scripts or inline SVG. Images load through
`img`/`picture` only — no HTML injection, no referrer sent — and a failed load falls back to the
local icon. A deployment can further restrict image sources with a CSP `img-src` directive.
Root-relative paths resolve against the origin of the application that renders the component.

## 3. Application appearance

```tsx
import { AuthPanel } from '@mosaic-base/auth-ui';

<AuthPanel
  appearance={{
    theme: 'system',        // light | dark | system; SSR uses CSS media queries
    variant: 'embedded',   // card | embedded
    variables: {
      accentColor: '#2155a5',
      borderRadius: '8px',
      fontFamily: 'inherit',
      spacing: '24px',
    },
  }}
  renderMethodIcon={method => {
    if (method.connectionKey === 'company-sso') return <CompanyIcon />;
    return undefined;      // fall back to default resolution; null hides the icon explicitly
  }}
  slots={{ header: <ProjectLogo />, footer: <PrivacyLinks /> }}
/>
```

Additional variables: `textColor`, `mutedColor`, `backgroundColor`, `inputBackgroundColor`,
`borderColor`. An outer `style` still overrides layout directly, and `fieldRenderers` / `renderField`
keep customising fields. `embedded` removes the card background, border, shadow and outer padding
so the host supplies the surface.

`AuthMethodIcon` can be imported on its own for application-built buttons. An override icon is
decorative content — it never becomes an extra interactive control; the method button's text
carries the accessible name.

## 4. Custom component presentation

Input methods use a tab on top with their content above; redirect methods appear as plain icon
buttons at the bottom. An explicitly chosen or Realm-default input path wins, otherwise the first
form is used — and when the Realm default is a redirect, the input form is still shown first with
no automatic redirect. A `custom-ui` method requires a tab click or a start button; its presence
in the catalog never triggers an automatic `begin`. When custom UI is the only method, the initial
tab shows the start button.

Once `custom-ui` is selected, the component renders in the same content area below the tab. It is
not wrapped in the default form, opens no extra dialog and needs no shared step hook. A successful
cancel returns to the default input tab, and switching methods never carries sensitive input
across.

Tabs support arrow keys, Home/End focus and Enter/Space activation; focusing never starts an
authentication. On narrow screens tabs scroll horizontally and icons wrap. Bottom icons keep a full
`aria-label`/`title`, and several `connectionKey`s under one brand stay separate. Content and
redirects are distinguished by `mode` — the platform adds no per-brand branching.

Local registration stays the same:

```tsx
const loginUi = createLoginUiRegistry();
loginUi.register('supplier.login', lazy(() => import('./SupplierLogin')));
<AuthProvider client={client} realmKey="default-client" loginUi={loginUi}>
  <AuthPanel />
</AuthProvider>
```

Loading and startup show a safe placeholder; a component that is not installed shows a
user-readable explanation; a render failure is caught by the error boundary and cancels the stale
transaction. Retrying remounts the component and starts a new transaction. A failed import cached
by `React.lazy` itself may need a page refresh before the component can be downloaded again.

The component drives `bridge.invoke` / `onReady` / `onCancel` on its own. Controls are disabled
during the final platform hand-off; at every other stage the user may leave, an invalidated
callback cannot complete a sign-in, and an action that returns late cleans up the old transaction
again. Success is still confirmed by reading the platform session.

## 5. Verification and experience

- The normal project sign-in page: `http://localhost:8086/auth` (the dev Portal), reading the real
  Realm public configuration.
- The developer showcase page: `http://localhost:8086/examples/auth-custom-ui`, which can switch
  theme and `card`/`embedded`. It reads the real catalog too — an example that is not registered
  in the catalog never becomes a production login path.
- `pnpm --filter @mosaic-base/auth-ui test` — SSR, field rendering, logos, application overrides
  and theme checks.
- `node scripts/auth-login-modes-ui-e2e.mjs` — a real page plus an explicitly labelled API
  fixture, covering logos, same-slug paths, custom components, cancellation, late responses,
  failures and retry.
- `node scripts/auth-form-ui-e2e.mjs` — live dev email/username switching and a fixture multi-step
  form.

## 6. References

- [Clerk appearance options](https://clerk.com/docs/react/guides/customizing-clerk/appearance-prop/options)
  — theme, embedded appearance and button display parameters.
- [Clerk custom flows](https://clerk.com/docs/guides/development/custom-flows/overview)
  — prebuilt UI and fully custom flows side by side.
- [Auth0 custom connections](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/oauth2)
  — connection name and icon metadata.
- [Google branding guidelines](https://developers.google.com/identity/branding-guidelines)
  — official icons and button branding.
