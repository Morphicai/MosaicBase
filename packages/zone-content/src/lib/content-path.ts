export const contentRootNames = ['blog', 'news', 'announcements', 'article'] as const;
export type ContentRoot = typeof contentRootNames[number];

export function parseContentPath(pathname: string) {
  const parts = pathname.replace(/\/$/, '').split('/').slice(1);
  const root = contentRootNames.find(name => name === parts[0]);
  if (!root) return null;
  if (parts.length === 1) return { root };
  const identifier = (part: string) => {
    try {
      const value = decodeURIComponent(part);
      return /^[^/?#\u0000-\u001f\u007f]+$/.test(value) ? value : undefined;
    } catch { return undefined; }
  };
  if (root === 'article') {
    if (parts.length === 2 && numericId(parts[1])) return { root, categoryId: parts[1] };
    if (parts.length === 3 && parts[1] === 'content' && numericId(parts[2])) return { root, entry: parts[2] };
  } else if (parts.length === 2) {
    const entry = identifier(parts[1]);
    if (entry) return { root, entry };
  }
  return null;
}

export const numericId = (entry: string) => /^[1-9]\d{0,15}$/.test(entry) && Number.isSafeInteger(Number(entry));
