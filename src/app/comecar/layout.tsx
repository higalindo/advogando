import { headers } from "next/headers";
import { createClient as createSb } from "@supabase/supabase-js";
import { Tracking } from "@/components/tracking";

type TrackingCfg = { meta_pixel_id?: string; google_tag_id?: string; google_ads_conversion?: string };

/** Funil de cadastro: mede Lead/CompleteRegistration com os IDs do painel admin (site_settings.tracking). */
async function getTracking(): Promise<TrackingCfg | null> {
  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
    const sb = createSb(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { data } = await sb.from("site_settings").select("value").eq("key", "tracking").maybeSingle();
    return (data?.value ?? null) as TrackingCfg | null;
  } catch {
    return null;
  }
}

export default async function ComecarLayout({ children }: { children: React.ReactNode }) {
  const [tracking, h] = await Promise.all([getTracking(), headers()]);
  return (
    <>
      {children}
      <Tracking nonce={h.get("x-nonce") ?? undefined} metaPixelId={tracking?.meta_pixel_id} googleTagId={tracking?.google_tag_id} adsConversion={tracking?.google_ads_conversion} />
    </>
  );
}
