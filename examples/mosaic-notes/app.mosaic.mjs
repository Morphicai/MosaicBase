import { defineApp } from '@mosaic-base/app-runtime';

export default defineApp({
  appKey: 'mosaic-notes',
  name: 'Mosaic Notes',
  description: 'An independent notes app with private notebooks for signed-in users, public articles, and a publishing workspace in Mosaic Admin.',
  healthPath: '/health',
  entries: [
    { id: 'page', type: 'page', pathPattern: '/notes/*', basePath: '/' },
    { id: 'public-api', type: 'publicApi', scope: 'notes', basePath: '/public' },
    { id: 'admin', type: 'admin', scope: 'notes-admin', embedPath: '/manage', esmApp: true, permission: 'notes:read' },
  ],
  permissions: { notes: ['read', 'write'] },
  requests: [
    { code: 'shell-config:read', reason: 'Load platform and business SDKs from the global registry.' },
    { code: 'auth:introspect', reason: 'Verify visitor and delegated administrator identities.' },
  ],
  sdkRequirements: [
    { id: 'mosaic.auth', target: 'browser', major: 1 },
    { id: 'mosaic.auth', target: 'node', major: 1 },
    { id: 'mosaic.i18n', target: 'node', major: 1 },
    { id: 'mosaic.site.config', target: 'node', major: 1 },
    { id: 'app.mosaic-notes.personal', target: 'browser', major: 1 },
  ],
  sdkPackages: [{
    name: 'sdk',
    exports: {
      personal: {
        source: './sdk.mjs',
        major: 1,
        targets: ['browser', 'node'],
        description: 'Manage private notes belonging to the current visitor.',
        usage: 'Set the registered Notes API scope in capabilityOptions and call list().',
      },
    },
  }],
});
