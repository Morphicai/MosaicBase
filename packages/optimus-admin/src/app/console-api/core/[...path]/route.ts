import { NextRequest, NextResponse } from "next/server";
import { COOKIE, gateway, originAllowed } from "../../../../lib/core";
async function proxy(
    request: NextRequest,
    { params }: { params: Promise<{ path: string[] }> },
) {
    const token = request.cookies.get(COOKIE)?.value;
    if (!token)
        return NextResponse.json(
            { code: 401, error: "UNAUTHORIZED", msg: "请重新登录" },
            { status: 401 },
        );
    if (!["GET", "HEAD"].includes(request.method) && !originAllowed(request))
        return NextResponse.json(
            { code: 403, error: "FORBIDDEN_ORIGIN", msg: "请求来源不允许" },
            { status: 403 },
        );
    const segments = (await params).path;
    if (
        segments.some(
            (segment) =>
                !segment ||
                segment === "." ||
                segment === ".." ||
                segment.includes("/") ||
                segment.includes("\\"),
        )
    )
        return NextResponse.json(
            { code: 400, error: "INVALID_PATH", msg: "请求路径无效" },
            { status: 400 },
        );
    if (
        ![
            "site",
            "article",
            "category",
            "files",
            "user",
            "role",
            "perm",
            "auth",
            "dictionary",
            "document",
            "i18n",
            "contact",
        ].includes(segments[0])
    )
        return NextResponse.json(
            { code: 404, error: "NOT_FOUND", msg: "接口不存在" },
            { status: 404 },
        );
    try {
        const headers = new Headers();
        headers.set("Authorization", "Bearer " + token);
        const contentType = request.headers.get("content-type");
        if (contentType) headers.set("Content-Type", contentType);
        const response = await fetch(
            gateway() +
                "/api/" +
                segments.map(encodeURIComponent).join("/") +
                request.nextUrl.search,
            {
                method: request.method,
                headers,
                body: ["GET", "HEAD"].includes(request.method)
                    ? undefined
                    : await request.arrayBuffer(),
                cache: "no-store",
                redirect: "manual",
                signal: AbortSignal.timeout(20000),
            },
        );
        const outgoingHeaders = new Headers({ "Cache-Control": "no-store" });
        for (const key of [
            "content-type",
            "content-disposition",
            "x-request-id",
        ]) {
            const value = response.headers.get(key);
            if (value) outgoingHeaders.set(key, value);
        }
        return new NextResponse(response.body, {
            status: response.status,
            headers: outgoingHeaders,
        });
    } catch {
        return NextResponse.json(
            { code: 503, error: "UNAVAILABLE", msg: "平台服务暂时不可用，请稍后重试" },
            { status: 503 },
        );
    }
}
export {
    proxy as GET,
    proxy as POST,
    proxy as PUT,
    proxy as PATCH,
    proxy as DELETE,
};
