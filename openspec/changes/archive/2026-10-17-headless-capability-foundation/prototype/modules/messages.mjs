/** Domain SDK owns its API path; all networking comes from the injected host transport. */
export function createSdk({ http }) {
  return {
    async load(locale) {
      const result = await http.get(`/messages?locale=${encodeURIComponent(locale)}`);
      return { ...result, provider: '默认词条 MF' };
    },
  };
}
