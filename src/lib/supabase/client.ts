"use client";
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/** True when the Supabase environment variables are set. Solo play works without them. */
export const supabaseConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

export function supabaseBrowser(): SupabaseClient {
  if (!client) {
    client = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  }
  return client;
}

/**
 * Send a request without waiting for it. Supabase query builders are lazy: they
 * only run when awaited or .then()'d, so `void sb.rpc(...)` silently sends nothing.
 */
export function fire(query: PromiseLike<unknown>): void {
  Promise.resolve(query).then(() => {}, () => {});
}
