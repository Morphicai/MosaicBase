export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.MOSAIC_SHELL_API_URL) {
    const { initializeShellHost } = await import('./server');
    await initializeShellHost();
  }
}
