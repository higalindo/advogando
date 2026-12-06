import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { OnboardingForm } from "./form";
import { Logo } from "@/components/logo";

export const metadata: Metadata = { title: "Configurar escritório", robots: { index: false } };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Onboarding() {
  const { supabase, user, profile } = await requireUser();
  const { data: m } = await supabase.from("office_members").select("office_id").eq("user_id", user.id).limit(1);
  if (m?.length) redirect("/app/hoje");

  // Pré-preenche com o cadastro do site só se ele veio deste navegador (cookie adv_lead) e é do mesmo e-mail.
  const leadId = (await cookies()).get("adv_lead")?.value ?? "";
  const { data: lead } = UUID_RE.test(leadId)
    ? await createAdminClient().from("signup_leads")
      .select("name, office_name, oab_uf, oab_number").eq("id", leadId).eq("email", (user.email ?? "").trim().toLowerCase())
      .is("consumed_at", null).not("accepted_terms_at", "is", null)
      .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString()).maybeSingle()
    : { data: null };

  const nome = (profile?.full_name || lead?.name || "").trim().split(" ")[0];
  // Sem cadastro do site e sem nome no perfil: o formulário pede o nome da pessoa (só para o perfil; a OAB pode ser de outro advogado).
  const needName = !lead && !(profile?.full_name ?? "").trim();
  return (
    <main className="paper-glow grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-lg">
        <Logo size="sm" className="mb-8" />
        <p className="eyebrow">Quase lá</p>
        <h1 className="mt-2 text-title-1 text-ink">Vamos montar seu escritório</h1>
        <p className="mt-1.5 font-voice text-[1.125rem] leading-[1.625rem]">Três respostas e começamos a ler o DJEN por você.</p>
        <p className="mt-3 text-body text-ink-2">Olá{nome ? `, ${nome}` : ""}. Depois disso, as publicações da sua OAB começam a chegar sozinhas.</p>
        <OnboardingForm defaults={{ officeName: lead?.office_name ?? "", oabUf: lead?.oab_uf ?? "", oabNumber: lead?.oab_number ?? "" }} needName={needName} email={user.email ?? ""} temSenha={!!user.user_metadata?.senha_definida_em} />
      </div>
    </main>
  );
}
