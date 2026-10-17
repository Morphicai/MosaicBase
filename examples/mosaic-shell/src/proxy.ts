import { NextResponse, type NextRequest } from 'next/server';
import { apiTarget, authNodeModule } from './server';

export async function proxy(request: NextRequest) {
  // Public pages never participate in identity reads or renewal.
  if (!request.cookies.has('clientRefreshToken')) return NextResponse.next();
  const { renewServerSession } = await authNodeModule();
  const handoff = await renewServerSession({ apiBaseUrl: apiTarget(), requestHeaders: request.headers });
  const response = NextResponse.next({ request: { headers: handoff.requestHeaders } });
  for (const cookie of handoff.setCookies) response.headers.append('set-cookie', cookie);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
export const config = { matcher: ['/auth'] };
