import { notFound, redirect } from "next/navigation";
import { OrderWorkspaceRoute } from "@/components/order-workspace";
import { StatusPanel } from "@/components/status-panel";
import { commerceRoute } from "@/lib/commerce-route";
import { dictionary } from "@/lib/dictionary";

export default async function CommercePage() {
    const result = await commerceRoute();
    if (result.kind === "ready") return <OrderWorkspaceRoute approved={result.approved} app={result.app} />;
    if (result.kind === "redirect") redirect(result.location);
    if (result.kind === "not-found") notFound();
    const { t } = await dictionary();
    return <StatusPanel t={t} kind={result.kind} retry="" />;
}
