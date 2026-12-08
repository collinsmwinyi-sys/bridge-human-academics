import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase client — configured entirely from environment variables.
 *
 * Set these in `.env.local` (local dev) or in the hosting platform's
 * environment settings (see BACKEND_SETUP.md):
 *
 *   VITE_SUPABASE_URL=
 *   VITE_SUPABASE_ANON_KEY=
 *
 * When either value is missing the app runs in local demo mode:
 * `supabase` is null, `isSupabaseConfigured` is false, and the data
 * layer (src/lib/data.ts) falls back to browser-local storage so every
 * flow keeps working exactly as it did before the backend existed.
 * This module must never throw at import time.
 */

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured: boolean = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl as string, supabaseAnonKey as string)
  : null;
