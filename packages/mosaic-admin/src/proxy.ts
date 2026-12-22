import { NextResponse, type NextRequest } from "next/server";
import { getNextESMAppAddress } from "@norejs/esmapp/next";

export function proxy(request: NextRequest) {
    const headers = new Headers(request.headers);
    headers.set("x-esmapp-address", getNextESMAppAddress(request));
    return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/commerce/:path*", "/embed/order-service/:path*"] };
