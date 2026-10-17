/** Process liveness; Core/database and business behavior are checked separately. */
export function GET() { return Response.json({ status: 'ok', role: 'reference-site' }, { headers: { 'Cache-Control': 'no-store' } }); }
