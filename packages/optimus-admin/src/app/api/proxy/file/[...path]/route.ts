import { NextRequest, NextResponse } from "next/server";
import { gateway } from "../../../../../lib/core";

/** Same public media route as the Gateway, for standalone Admin development. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const key = (await params).path.join("/");
    if (!key || /[\\\x00-\x1f]/.test(key) || key.includes("..")) return new NextResponse(null, { status: 400 });
    try {
        const upstream = await fetch(gateway() + "/api/proxy/file/" + encodeURIComponent(key) + request.nextUrl.search, { cache: "no-store", signal: AbortSignal.timeout(20000) });
        const headers = new Headers({ "X-Content-Type-Options": "nosniff" });
        for (const name of ["content-type", "cache-control"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); }
        return new NextResponse(upstream.body, { status: upstream.status, headers });
    } catch { return new NextResponse(null, { status: 503 }); }
}
