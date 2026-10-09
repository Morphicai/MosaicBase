import { handleApi } from "@/lib/server-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleApi(request, (await context.params).path.join("/"));
}
export { handle as GET, handle as POST, handle as DELETE, handle as PUT, handle as PATCH };
