import { redirect } from "next/navigation";
import { core, requireSession } from "../../lib/core";
import WorkspaceShell from "../../components/WorkspaceShell";
export default async function WorkspaceLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const setup = await core<{ isInitialized: boolean }>("/setup/status");
    if (!setup.data.isInitialized) redirect("/setup");
    const { user, codes } = await requireSession();
    return (
        <WorkspaceShell user={user} codes={codes}>
            {children}
        </WorkspaceShell>
    );
}
