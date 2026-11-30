import { notFound, redirect } from "next/navigation";
import { HOME_COPY_PATH, homeCopyPilotEnabled } from "@/lib/home-copy-pilot";

export default async function LegacyHomeCopyPage({ searchParams }: { searchParams: Promise<{ language?: string }> }) {
  if (!homeCopyPilotEnabled()) notFound();
  const { language } = await searchParams;
  const suffix = typeof language === "string" ? `&language=${encodeURIComponent(language)}` : "";
  redirect(HOME_COPY_PATH + suffix);
}
