import { redirect } from "next/navigation";
import { StatusPanel } from "@/components/status-panel";
import { Card, CardContent } from "@/components/ui/card";
import { CoreError } from "@/lib/core";
import { CONTENT_MODELS_PATH } from "@/lib/content-models-contract";
import { interfaceText } from "@/lib/interface-text";
import type { Dictionary } from "@/lib/dictionary";

/**
 * 试点页取数失败时的统一呈现。会话失效回登录页；没有可见性给禁止面板；
 * 应用已停用单独说明（记录保留）；其余一律是不可用，不显示成「没有内容」。
 */
export function contentFailurePanel(t: Dictionary, error: unknown): React.ReactNode {
  if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
  if (error instanceof CoreError && error.status === 410) {
    const text = interfaceText(t);
    return (
      <Card>
        <CardContent className="space-y-2">
          <p role="alert" className="font-medium">{text("admin.content.scope.disabled")}</p>
          <p className="text-sm text-muted-foreground">{text("admin.content.scope.disabledhint")}</p>
        </CardContent>
      </Card>
    );
  }
  return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={CONTENT_MODELS_PATH} />;
}
