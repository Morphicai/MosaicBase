import { ClientUserInfo, OptimusClient } from "..";

export interface SupabaseSessionClient {
  auth: {
    getSession(): Promise<{ data: { session: { access_token?: string } | null } }>;
    signOut?(): Promise<unknown>;
  };
}

/** Optional bridge: caller supplies its already-created Supabase client; no SDK dependency or token persistence. */
export function createSupabaseBridge(client: OptimusClient, supabase: SupabaseSessionClient, connectionKey: string) {
  return {
    async exchangeCurrentSession(): Promise<ClientUserInfo | null> {
      const result = await supabase.auth.getSession();
      const accessToken = result.data.session?.access_token;
      if (!accessToken) return client.auth.me();
      const transaction = await client.auth.begin(connectionKey);
      return client.auth.complete(transaction.transactionId, { accessToken });
    },
    async logout(): Promise<void> {
      await client.auth.logout();
      await supabase.auth.signOut?.();
    },
  };
}
