import { NextRequest, NextResponse } from "next/server";
import {
    COOKIE,
    cookieOptions,
    gateway,
    getSession,
    originAllowed,
} from "../../../lib/core";
export async function GET() {
    const session = await getSession();
    return NextResponse.json(
        { code: session ? 200 : 401, data: session },
        {
            status: session ? 200 : 401,
            headers: { "Cache-Control": "no-store" },
        },
    );
}
export async function POST(request: NextRequest) {
    if (!originAllowed(request))
        return NextResponse.json(
            { code: 403, error: "FORBIDDEN_ORIGIN", msg: "请求来源不允许" },
            { status: 403 },
        );
    try {
        const body = await request.json();
        const input = {
            account: body.account,
            password: body.password,
            captchaId: body.captchaId,
            verifyCode: body.verifyCode,
        };
        const response = await fetch(gateway() + "/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
            cache: "no-store",
            signal: AbortSignal.timeout(10000),
        });
        const result = await response.json();
        if (result.code !== 200 || typeof result.data?.accessToken !== "string")
            return NextResponse.json(
                { code: result.code, msg: result.msg || "登录失败" },
                { status: 401 },
            );
        const authorization = result.data.accessToken;
        if (!authorization.startsWith("Bearer "))
            throw Error("Invalid platform authorization result");
        const token = authorization.slice("Bearer ".length);
        const payload = JSON.parse(
            Buffer.from(token.split(".")[1], "base64url").toString(),
        );
        const maxAge = Math.max(
            0,
            Math.min(
                86400,
                Number(payload.exp) - Math.floor(Date.now() / 1000),
            ),
        );
        if (!Number.isFinite(maxAge) || !maxAge)
            throw Error("Invalid platform session");
        const outgoing = NextResponse.json(
            { code: 200, data: { user: result.data.user } },
            { headers: { "Cache-Control": "no-store" } },
        );
        outgoing.cookies.set(COOKIE, token, cookieOptions(maxAge));
        return outgoing;
    } catch {
        return NextResponse.json(
            { code: 503, error: "UNAVAILABLE", msg: "登录服务暂时无法连接，请重试" },
            { status: 503 },
        );
    }
}
export async function DELETE(request: NextRequest) {
    if (!originAllowed(request))
        return NextResponse.json(
            { code: 403, error: "FORBIDDEN_ORIGIN", msg: "请求来源不允许" },
            { status: 403 },
        );
    const response = NextResponse.json(
        { code: 200, data: null },
        { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(COOKIE, "", cookieOptions(0));
    return response;
}
