import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { readRequestAuth } from '@mosaic-base/site-kit/server';
import { getSite } from "@mosaic-base/site-kit/server";
import ProfileClient, { type ProfileUser } from "./ProfileClient";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
    const requestHeaders = await headers();
    const { session } = await readRequestAuth(new Headers(requestHeaders));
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
