import "server-only";
import { createClient as createSb } from "@supabase/supabase-js";

export type TrackingCfg = { meta_pixel_id?: string; google_tag_id?: string; google_ads_conversion?: string };

/** IDs de medição do painel admin (site_settings.tracking). Usado no funil de cadastro: /comecar e /app/onboarding. */
export async function getTracking(): Promise<TrackingCfg | null> {
  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
    const sb = createSb(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { data } = await sb.from("site_settings").select("value").eq("key", "tracking").maybeSingle();
    return (data?.value ?? null) as TrackingCfg | null;
  } catch {
    return null;
  }
}
