import { createOptimusClient, createSupabaseBridge, type SupabaseSessionClient } from "../src";

/** `supabase` is created by the host from its public URL and Publishable Key. */
export async function loginWithSupabase(
  supabase: SupabaseSessionClient & { auth: SupabaseSessionClient["auth"] & { signInWithPassword(input: { email: string; password: string }): Promise<{ error: Error | null }> } },
  email: string,
  password: string,
) {
  const result = await supabase.auth.signInWithPassword({ email, password });
  if (result.error) throw result.error;
  const client = createOptimusClient({ apiBaseUrl: "/api", realmKey: "shop-web", appId: "shop-web" });
  return createSupabaseBridge(client, supabase, "supabase-web").exchangeCurrentSession();
}
