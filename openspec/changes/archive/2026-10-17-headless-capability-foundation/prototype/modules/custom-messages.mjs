/** Same interface, independently built remote. Shell and the business caller do not change. */
export function createSdk({ http }) {
  return {
    async load(locale) {
      const result = await http.get(`/custom-messages?locale=${encodeURIComponent(locale)}`);
      return { ...result, provider: '自定义词条 MF' };
    },
  };
}
