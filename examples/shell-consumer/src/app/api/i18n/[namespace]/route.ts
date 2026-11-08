import { apiTarget } from '../../../../server';
export async function GET(request: Request, { params }: { params: Promise<{ namespace: string }> }) {
  const { namespace } = await params;
  const source = new URL(request.url), target = new URL(apiTarget().replace(/\/$/, '') + `/i18n/${encodeURIComponent(namespace)}`);
  target.searchParams.set('locale', source.searchParams.get('locale') || 'en-US');
  // This minimal public proxy intentionally forwards no browser credentials.
  const response = await fetch(target, { cache: 'no-store', credentials: 'omit' });
  return new Response(response.body, { status: response.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
