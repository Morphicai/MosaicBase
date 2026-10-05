import { NextRequest, NextResponse } from "next/server";
import { gateway, originAllowed } from "../../../../lib/core";
async function proxy(
    request: NextRequest,
    { params }: { params: Promise<{ path: string[] }> },
) {
    const path = (await params).path.join("/");
    const allowed =
        request.method === "GET"
            ? ["setup/status", "captcha/img"]
            : request.method === "POST"
            ? ["setup/initialize"]
            : [];
    if (!allowed.includes(path))
        return NextResponse.json(
            { code: 404, error: "NOT_FOUND", msg: "接口不存在" },
            { status: 404 },
        );
    if (request.method === "POST" && !originAllowed(request))
        return NextResponse.json(
            { code: 403, error: "FORBIDDEN_ORIGIN", msg: "请求来源不允许" },
            { status: 403 },
        );
    try {
        const response = await fetch(gateway() + "/api/" + path, {
            method: request.method,
            headers: { "Content-Type": "application/json" },
            body: request.method === "POST" ? await request.text() : undefined,
            cache: "no-store",
            signal: AbortSignal.timeout(20000),
        });
        return new NextResponse(response.body, {
            status: response.status,
            headers: {
                "Content-Type": "application/json",
                "Cache-Control": "no-store",
            },
        });
    } catch {
        return NextResponse.json(
            { code: 503, error: "UNAVAILABLE", msg: "平台服务暂时不可用，请稍后重试" },
            { status: 503 },
        );
    }
}
export { proxy as GET, proxy as POST };
