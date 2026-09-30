/** Same output boundary for Driver conformance and transport serialization. */
export function assertNoSensitiveIdentityOutput(value: unknown, path = ''): void {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = path ? path + '.' + key : key;
    const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    // This field describes a token format; it never contains the token itself.
    if (path === 'evidence' && normalized === 'access_token_type') {
      if (typeof child !== 'string' || !child || child.length > 100) {
        throw new Error('Provider token type metadata is invalid');
      }
      continue;
    }
    if (/(^|[_-])(token|password|secret|cookie|authorization|credential|api[_-]?key|private[_-]?key|session[_-]?key)([_-]|$)/i.test(normalized)) {
      throw new Error('Provider identity must not contain credential material at ' + childPath);
    }
    assertNoSensitiveIdentityOutput(child, childPath);
  }
}
