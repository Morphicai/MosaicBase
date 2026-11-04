import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
import { core } from "@/lib/core";
import { InvitationAcceptForm } from "@/components/invitation-accept-form";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type InvitationShape = {
  maskedEmail: string;
  activationPath: "sso" | "local";
  connectionDisplayName: string | null;
  begin: { realmKey: string; connectionKey: string; applicationKey: string } | null;
  expiresAt: string;
  emailVerified: boolean;
};

/**
 * 受邀人落地页(公开):token 即凭据。服务端先取邀请形态,四态无效 token
 * 在 Core 返回同一 404 文案,这里只渲染通用失效面板(防枚举语义不穿透到 UI)。
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const [{ t, locale }, { token }] = await Promise.all([dictionary(), params]);
  const text = interfaceText(t);
  let shape: InvitationShape | null = null;
  if (TOKEN.test(token)) {
    try {
      shape = await core<InvitationShape>(`auth/invitations/${token}`);
    } catch {
      shape = null;
    }
  }
  if (!shape) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl"><h1>{text("admin.invite.title")}</h1></CardTitle>
        </CardHeader>
        <CardContent>
          <p role="alert" className="text-sm text-destructive">{text("admin.invite.invalid")}</p>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl"><h1>{text("admin.invite.title")}</h1></CardTitle>
        <CardDescription>{text("admin.invite.intro", { email: shape.maskedEmail })}</CardDescription>
      </CardHeader>
      <CardContent>
        <InvitationAcceptForm token={token} shape={shape} t={t} locale={locale} />
      </CardContent>
    </Card>
  );
}

