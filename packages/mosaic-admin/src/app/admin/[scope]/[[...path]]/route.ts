import { adminPlaneProxy } from "@/lib/embed";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handle(
    request: Request,
    context: { params: Promise<{ scope: string; path?: string[] }> },
) {
    const params = await context.params;
    return adminPlaneProxy(request, params.scope, params.path || []);
}
export {
    handle as GET,
    handle as HEAD,
    handle as POST,
    handle as PUT,
    handle as PATCH,
    handle as DELETE,
    handle as OPTIONS,
};
