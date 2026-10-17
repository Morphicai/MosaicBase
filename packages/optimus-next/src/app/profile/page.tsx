import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createServerAuthClient } from "@mosaic-base/auth-sdk";
import { getSite } from "../../lib/public-content";
import ProfileClient, { type ProfileUser } from "./ProfileClient";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
    const requestHeaders = await headers();
    const realmKey =
        process.env.NEXT_PUBLIC_OPTIMUS_AUTH_REALM_KEY || "default-client";
    const gateway = (
        process.env.OPTIMUS_GATEWAY_URL ||
        process.env.OPTIMUS_API_URL ||
        "http://localhost:8084"
    )
        .replace(/\/api\/?$/, "")
        .replace(/\/$/, "");
    const auth = createServerAuthClient({
        apiBaseUrl: gateway + "/api",
        realmKey,
        requestHeaders,
    });
    const session = await auth.getUser();
    auth.dispose();
    if (session.error)
        return (
            <main className="mx-auto max-w-3xl px-6 py-16" role="alert">
                Authentication is temporarily unavailable. Refresh to try again.
            </main>
        );
    if (!session.data.user) redirect("/auth?redirect=/profile");

    const locale = await getSite()
        .then((site) => site.language)
        .catch(() => "en-US");
    return (
        <ProfileClient
            initialUser={session.data.user as ProfileUser}
            locale={locale}
        />
    );
}
