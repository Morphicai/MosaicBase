import { cookies } from "next/headers";
import { cache } from "react";
import { redirect } from "next/navigation";

export const COOKIE = "morphix-admin";
export interface AdminUser {
    id: string;
    account: string;
    fullName?: string;
    email?: string;
    type: number;
}
export interface CoreResult<T> {
    code: number;
    msg?: string;
    data: T;
}
export function gateway() {
    const origin = new URL(
        process.env.OPTIMUS_GATEWAY_URL || "http://localhost:8084",
    );
    if (
        !["http:", "https:"].includes(origin.protocol) ||
        origin.username ||
        origin.password
    )
        throw Error("Invalid Gateway configuration");
    return origin.origin;
}
export async function core<T>(
    path: string,
    token?: string,
): Promise<CoreResult<T>> {
    const response = await fetch(gateway() + "/api" + path, {
        headers: token ? { Authorization: "Bearer " + token } : {},
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401) return { code: 401, data: null as T };
    if (!response.ok)
        throw Error("Platform request failed: " + response.status);
    return response.json();
}
export const getSession = cache(async () => {
    const token = (await cookies()).get(COOKIE)?.value;
    if (!token) return null;
    const [me, perms] = await Promise.all([
        core<AdminUser>("/user/me", token),
        core<string[]>("/perm/user/codes", token),
    ]);
    if (me.code === 401 || perms.code === 401) return null;
    if (me.code !== 200 || perms.code !== 200)
        throw Error("Platform session could not be verified");
    return { user: me.data, codes: perms.data };
});
export async function requireSession() {
    const session = await getSession();
    if (!session) redirect("/login");
    return session;
}
export function originAllowed(request: Request) {
    const configured = process.env.ADMIN_PUBLIC_URL;
    const expected = new URL(configured || request.url).origin;
    return request.headers.get("origin") === expected;
}
export function cookieOptions(maxAge: number) {
    return {
        httpOnly: true,
        sameSite: "lax" as const,
        path: "/",
        secure: (process.env.ADMIN_PUBLIC_URL || "http://localhost").startsWith(
            "https://",
        ),
        maxAge,
    };
}
