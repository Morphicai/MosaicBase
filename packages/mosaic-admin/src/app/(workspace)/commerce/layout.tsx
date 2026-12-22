import { OrderWorkspace } from "@/components/order-workspace";
import { commerceRoute } from "@/lib/commerce-route";

export default async function CommerceLayout({ children }: { children: React.ReactNode }) {
    const result = await commerceRoute();
    return <OrderWorkspace locale={result.locale} initial={result.kind === "ready" ? result.approved : undefined}>
        {children}
    </OrderWorkspace>;
}
