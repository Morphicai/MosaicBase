import { apiTarget } from '../../../../../../server';
export async function GET(_request: Request, { params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  const response = await fetch(`${apiTarget().replace(/\/$/, '')}/public/shell/${encodeURIComponent(appId)}/bootstrap`, { credentials: 'omit', cache: 'no-store' });
  return new Response(response.body, { status: response.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
