import { Brand } from "@/components/brand";
import { Controls } from "@/components/controls";
import { dictionary } from "@/lib/dictionary";
export default async function EntryLayout({ children }: { children: React.ReactNode }) {
  const { t, locale } = await dictionary();
  return <div className="min-h-svh bg-muted/30"><header className="flex flex-wrap items-center justify-between gap-4 border-b bg-background px-5 py-4 sm:px-10"><Brand compact /><Controls t={t} locale={locale} /></header><main className="mx-auto flex max-w-lg flex-col px-5 py-10 sm:py-16">{children}</main></div>;
}
