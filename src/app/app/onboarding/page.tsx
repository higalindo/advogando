import { redirect } from "next/navigation";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { DEFAULT_PLAN, parsePlan } from "@/lib/plans";
import { Tracking } from "@/components/tracking";
import { getTracking } from "@/lib/tracking-config";
import { OnboardingForm } from "./form";
import { Logo } from "@/components/logo";

export const metadata: Metadata = { title: "Configurar escritório", robots: { index: false } };

/**
 * Primeiro acesso (uma tela): nome, celular, se é advogado(a), escritório, cidade, OAB e plano.
 * A conta já existe (e-mail e senha ou Google); daqui segue para o cartão do teste em Escritório › Plano.
 */
export default async function Onboarding({ searchParams }: { searchParams: Promise<{ plano?: string }> }) {
  const { supabase, user, profile } = await requireUser();
  const { data: m } = await supabase.from("office_members").select("office_id").eq("user_id", user.id).limit(1);
  if (m?.length) redirect("/app/hoje");
  const sp = await searchParams;
  const [tracking, h] = await Promise.all([getTracking(), headers()]);

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  // Nome do perfil ou o que o Google informou.
  const nomeGoogle = typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : "";
  const nome = String(profile?.full_name || nomeGoogle || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const roleType = ["advogado", "escritorio", "nao_advogado"].includes(String(profile?.role_type)) ? String(profile?.role_type) : "";
  const telefone = typeof profile?.phone === "string" ? profile.phone : "";

  return (
    <main className="paper-glow grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-xl">
        <Logo size="sm" className="mb-8" />
        <p className="eyebrow">Conta criada</p>
        <h1 className="mt-2 text-title-1 text-ink">Agora, o seu escritório</h1>
        <p className="mt-1.5 font-voice text-[1.125rem] leading-[1.625rem]">Uma tela e começamos a ler o DJEN por você.</p>
        <OnboardingForm
          email={user.email ?? ""}
          defaults={{ fullName: nome, phone: telefone, roleType, plan: parsePlan(sp.plano) ?? DEFAULT_PLAN }}
        />
      </div>
      <Tracking nonce={h.get("x-nonce") ?? undefined} metaPixelId={tracking?.meta_pixel_id} googleTagId={tracking?.google_tag_id} adsConversion={tracking?.google_ads_conversion} />
    </main>
  );
}
