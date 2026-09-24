import { AuthBeginResult, ClientUserInfo, OptimusClient } from "..";

/** Returns a URL only—the host application decides whether/how to navigate. */
export function createWeChatWebBridge(client: OptimusClient, connectionKey: string) {
  return {
    async beginLogin(): Promise<AuthBeginResult> {
      const result = await client.auth.begin(connectionKey);
      if (result.kind !== "redirect" || !result.authorizationUrl) throw new Error("WeChat web connection did not return an authorization URL");
      return result;
    },
  };
}

/** `wx.login` stays in the mini-program host; this bridge submits only its one-time code. */
export function createWeChatMiniBridge(client: OptimusClient, connectionKey: string) {
  return {
    async completeLoginCode(code: string): Promise<ClientUserInfo> {
      const transaction = await client.auth.begin(connectionKey);
      return client.auth.complete(transaction.transactionId, { code });
    },
  };
}
