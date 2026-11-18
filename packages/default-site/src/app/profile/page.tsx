import { redirect } from "next/navigation";
import { getSitePresentation } from "../../lib/request-locale";
import { getSiteAuth } from "../../lib/request-auth";
import ProfileClient from "./ProfileClient";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
    const { session } = await getSiteAuth(false);
    if (session.error)
        return (
            <main className="mx-auto max-w-3xl px-6 py-16" role="alert">
                Authentication is temporarily unavailable. Refresh to try again.
            </main>
        );
    if (!session.data.user) redirect("/auth?redirect=/profile");

    const { language: locale } = await getSitePresentation();
    return (
        <ProfileClient
            locale={locale}
        />
    );
}
