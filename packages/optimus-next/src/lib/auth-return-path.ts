/** Browser-local authentication intent must remain a path on this application. */
export function safeReturnPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/';
  try {
    const base = 'https://mosaic-return.invalid';
    const target = new URL(value, base);
    return target.origin === base ? target.pathname + target.search + target.hash : '/';
  } catch { return '/'; }
}
