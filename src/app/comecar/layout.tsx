import { headers } from "next/headers";
import { Tracking } from "@/components/tracking";
import { getTracking } from "@/lib/tracking-config";

/** Funil de cadastro: mede Lead (conta criada) com os IDs do painel admin (site_settings.tracking). */
export default async function ComecarLayout({ children }: { children: React.ReactNode }) {
  const [tracking, h] = await Promise.all([getTracking(), headers()]);
  return (
    <>
      {children}
      <Tracking nonce={h.get("x-nonce") ?? undefined} metaPixelId={tracking?.meta_pixel_id} googleTagId={tracking?.google_tag_id} adsConversion={tracking?.google_ads_conversion} />
    </>
  );
}
