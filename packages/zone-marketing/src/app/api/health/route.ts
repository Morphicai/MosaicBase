/** Process liveness; Core/database and business behavior are checked separately. */
export function GET() { return Response.json({ status: 'ok', role: 'zone-marketing' }, { headers: { 'Cache-Control': 'no-store' } }); }
