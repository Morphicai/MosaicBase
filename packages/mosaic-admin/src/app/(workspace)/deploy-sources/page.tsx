import { redirect } from "next/navigation";
import { releaseSourcesRedirect } from "@/lib/delivery-workspace";

// 「发布来源」已并入应用注册的手动来源模式;旧地址只负责引导到新入口。
export default async function DeploySourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(releaseSourcesRedirect(await searchParams));
}
