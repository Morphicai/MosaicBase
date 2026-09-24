'use client';

import { createSupabaseBridge } from '@optimus/client-sdk';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { optimusNextClient } from './client';

export interface SupabasePortalAuth {
  supabase: SupabaseClient;
  connectionKey: string;
  exchangeCurrentSession: () => Promise<Awaited<ReturnType<typeof optimusNextClient.auth.me>>>;
  logout: () => Promise<void>;
}

let cached: SupabasePortalAuth | null | undefined;

/**
 * Build the optional Supabase bridge only in the browser and only when the
 * public Project URL/key and a platform Connection key have been configured.
 * No platform or provider secret is ever read from this module.
 */
export function getSupabasePortalAuth(): SupabasePortalAuth | null {
  if (cached !== undefined) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const connectionKey = process.env.NEXT_PUBLIC_OPTIMUS_SUPABASE_CONNECTION_KEY;
  if (!url || !publishableKey || !connectionKey) {
    cached = null;
    return cached;
  }
  const supabase = createClient(url, publishableKey);
  const bridge = createSupabaseBridge(optimusNextClient, supabase, connectionKey);
  cached = {
    supabase,
    connectionKey,
    exchangeCurrentSession: bridge.exchangeCurrentSession,
    logout: bridge.logout,
  };
  return cached;
}
