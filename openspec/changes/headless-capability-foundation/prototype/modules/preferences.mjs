/** An added business-owned SDK. The generic manager has no preferences-specific code. */
export function createSdk({ storage }) {
  return { get: () => storage.get('value'), set: value => storage.set('value', value), clear: () => storage.clear() };
}
