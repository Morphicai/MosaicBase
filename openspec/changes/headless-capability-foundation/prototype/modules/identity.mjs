/** Request-scope fixture only. This is NOT a login provider or production authorization. */
export function createSdk({ user, trace = () => {} }) {
  const current = user ? { id: user.id } : null;
  let closed = false;
  return {
    getUser() {
      if (closed) throw new Error('身份 SDK 已释放');
      return current ? { ...current } : null;
    },
    dispose() { closed = true; trace({ event: 'identity-disposed', user: current?.id || 'anonymous' }); },
  };
}
