import { request } from '../shared/utils/axios';

/** Auth Console only consumes write-only credential metadata, never secret payloads. */
export const authConsoleApi = {
  summary: () => request({ type: 'get', url: '/auth/control/summary' }),
  readiness: () => request({ type: 'get', url: '/auth/control/readiness' }),
  credentials: () => request({ type: 'get', url: '/auth/credentials' }),
  createCredential: (payload) => request({ type: 'post', url: '/auth/credentials', data: { payload }, showTip: false }),
  rotateCredential: (credentialRef, payload) => request({ type: 'post', url: '/auth/credentials/' + encodeURIComponent(credentialRef) + '/rotate', data: { payload }, showTip: false }),
  createConnection: (data) => request({ type: 'post', url: '/auth/control/connections', data, showTip: false }),
  createRealm: (data) => request({ type: 'post', url: '/auth/control/realms', data, showTip: false }),
  updateRealm: (realmKey, data) => request({ type: 'post', url: '/auth/control/realms/' + encodeURIComponent(realmKey), data, showTip: false }),
  bindConnection: (realmKey, data) => request({ type: 'post', url: '/auth/control/realms/' + encodeURIComponent(realmKey) + '/connections', data, showTip: false }),
  setConnectionStatus: (connectionKey, enabled) => request({ type: 'post', url: '/auth/control/connections/' + encodeURIComponent(connectionKey) + '/status', data: { enabled }, showTip: false }),
  updateConnectionConfiguration: (connectionKey, data) => request({ type: 'post', url: '/auth/control/connections/' + encodeURIComponent(connectionKey) + '/configuration', data, showTip: false }),
  archiveConnection: (connectionKey) => request({ type: 'post', url: '/auth/control/connections/' + encodeURIComponent(connectionKey) + '/archive', showTip: false }),
  restoreConnection: (connectionKey) => request({ type: 'post', url: '/auth/control/connections/' + encodeURIComponent(connectionKey) + '/restore', showTip: false }),
  archivedConnections: () => request({ type: 'get', url: '/auth/control/connections/archived' }),
  testConnections: () => request({ type: 'get', url: '/auth/control/connections/test' }),
  onboardingCatalog: () => request({ type: 'get', url: '/auth/onboarding/catalog' }),
  onboardingIntegrations: () => request({ type: 'get', url: '/auth/onboarding/integrations' }),
  onboardingManualPlan: (data) => request({ type: 'post', url: '/auth/onboarding/manual/plan', data, showTip: false }),
  onboardingManualApply: (data) => request({ type: 'post', url: '/auth/onboarding/manual/apply', data, showTip: false }),
  onboardingManagedDiscover: (data) => request({ type: 'post', url: '/auth/onboarding/managed/discover', data, showTip: false }),
  onboardingManagedApply: (data) => request({ type: 'post', url: '/auth/onboarding/managed/apply', data, showTip: false }),
  onboardingRun: (runId) => request({ type: 'get', url: '/auth/onboarding/runs/' + encodeURIComponent(runId) }),
  onboardingCancel: (runId) => request({ type: 'post', url: '/auth/onboarding/runs/' + encodeURIComponent(runId) + '/cancel', showTip: false }),
};
