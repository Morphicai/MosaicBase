/** Explicit user cache, not a session store or a source of authentication. */
export function createSdk({ storage }) {
  if (!storage) throw new Error('用户偏好 SDK 需要 platform.storage');
  const personal = storage.forUser();
  return { get: () => personal.get('value'), set: value => personal.set('value', value) };
}
