export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build' && process.env.MOSAIC_API_URL) {
    const { initializeSiteHost } = await import('./platform/server');
    await initializeSiteHost();
  }
}
