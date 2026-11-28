import { defineApp } from '@mosaic-base/app-runtime';

export default defineApp({
  appKey: '__MOSAIC_KEY__',
  name: '__MOSAIC_KEY__',
  healthPath: '/health',
  entries: [{ id: 'page', type: 'page', pathPattern: '/__MOSAIC_SCOPE__/*' }],
  requests: [{ code: 'shell-config:read', reason: 'Load the platform and business SDKs from the global registry.' }],
});
