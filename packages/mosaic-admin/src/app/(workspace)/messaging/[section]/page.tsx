import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { StatusPanel } from "@/components/status-panel";
import { WorkspacePageSkeleton } from "@/components/workspace-presentation";
import { MessagingWorkspace } from "@/components/messaging-workspace";
import { dictionary, type Dictionary } from "@/lib/dictionary";
import { messagingWorkspace } from "@/lib/messaging-management";
import { allowsMessagingSection, DEFAULT_MESSAGING_SECTION, MESSAGING_SECTIONS, messagingHref, type MessagingSection } from "@/lib/messaging-navigation";
import { requireAdmin, sessionToken } from "@/lib/session";

type Props = PageProps<"/messaging/[section]">;

export async function generateMetadata({ params }: Props) {
  const [{ t, locale }, { section }] = await Promise.all([dictionary(), params]);
  const item = MESSAGING_SECTIONS.find(item => item.key === section);
  return { title: item ? `${locale.startsWith("zh") ? item.zh : item.en} · ${t.workspaceNav.items.messaging}` : t.workspaceNav.items.messaging };
}

export default async function MessagingSectionPage({ params, searchParams }: Props) {
  const { section } = await params;
  const item = MESSAGING_SECTIONS.find(item => item.key === section);
  if (!item) {
    if (["scenes", "templates", "hooks"].includes(section)) redirect(messagingHref(DEFAULT_MESSAGING_SECTION));
    notFound();
  }
  const [query, { t, locale }, entry] = await Promise.all([searchParams, dictionary(), requireAdmin()]);
  const token = await sessionToken();
  if (!entry.user || !token) return <StatusPanel t={t} />;
  const permissions = entry.user.perms;
  if (!allowsMessagingSection(permissions, item)) return <StatusPanel t={t} kind="forbidden" />;

  const value = (key: string, pattern: RegExp) => typeof query[key] === "string" && pattern.test(query[key]) ? query[key] : "";
  const scene = value("scene", /^[a-z][a-z0-9-]{0,47}$/);
  const message = value("message", /^[a-f0-9-]{36}$/);
  return <Suspense fallback={<WorkspacePageSkeleton label={t.deployUi.common.loading} />}>
    <MessagingContent t={t} token={token} permissions={permissions} zh={locale.startsWith("zh")} section={item.key}
      scene={scene} message={message} />
  </Suspense>;
}

async function MessagingContent({ t, token, permissions, zh, section, scene, message }: {
  t: Dictionary; token: string; permissions: string[]; zh: boolean; section: MessagingSection; scene: string; message: string;
}) {
  try {
    const data = await messagingWorkspace(token, section);
    return <MessagingWorkspace key={section} section={section} data={data} permissions={permissions}
      initialScene={scene} initialMessage={message} zh={zh} />;
  } catch {
    return <StatusPanel t={t} kind="unavailable" retry={messagingHref(section)} />;
  }
}
