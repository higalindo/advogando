import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { OnboardingForm } from "./form";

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
  // Sem cadastro do site e sem nome no perfil: o formulário pede o nome do titular (conferido com a OAB).
  const needName = !lead && !(profile?.full_name ?? "").trim();
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-lg">
        <p className="eyebrow">Quase lá</p>
        <h1 className="mt-2 font-display text-4xl">Vamos montar seu escritório</h1>
        <p className="mt-2 text-ink-2">Olá{nome ? `, ${nome}` : ""}. São três respostas e começamos a buscar suas publicações no DJEN.</p>
        <OnboardingForm defaults={{ officeName: lead?.office_name ?? "", oabUf: lead?.oab_uf ?? "", oabNumber: lead?.oab_number ?? "" }} needName={needName} />
      </div>
    </main>
  );
}
