import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { trialDates, ddmm } from "@/lib/plans";

/**
 * Faixa do teste grátis no topo do app (montada em src/app/app/(shell)/layout.tsx):
 *  - reservado (sem cartão, modo leitura até cadastrar): "Cadastre o cartão para liberar os 7 dias grátis";
 *  - com cartão: "Teste até dd/mm · 1ª cobrança dd/mm · Gerenciar";
 *  - cancelado no teste: "Teste até dd/mm · sem cobrança · Reativar";
 *  - teste antigo, sem cartão: "Teste até dd/mm · cadastre o cartão para continuar".
 * Fora do teste não mostra nada. Falha de consulta: não mostra nada (a aba Plano tem tudo).
 */
export async function TrialBanner({ officeId, status, trialEndsAt }: { officeId: string; status: string; trialEndsAt: string | null }) {
  if (status !== "trialing") return null;
  const link = "/app/escritorio?parte=plano";
  const bar = "border-b border-brand-100 bg-brand-50 px-4 py-2 text-center text-small text-ink [&_a]:text-brand-700";
  if (!trialEndsAt) {
    return (
      <div className={bar} role="status">
        Cadastre o cartão para liberar os 7 dias grátis. Até lá o escritório fica em modo leitura; a primeira cobrança é só no 8º dia.{" "}
        <Link href={`${link}#trocar-plano`} className="font-semibold underline underline-offset-2">Cadastrar cartão</Link>
      </div>
    );
  }
  if (Date.parse(trialEndsAt) <= Date.now()) return null;
  let sub: { status: string } | null = null;
  try {
    const supabase = await createClient();
    const { data } = await supabase.from("subscriptions").select("status")
      .eq("office_id", officeId).in("status", ["trialing", "canceled"]).not("trial_ends_at", "is", null)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    sub = (data as { status: string } | null) ?? null;
  } catch { sub = null; }
  const { lastDay, chargeDay } = trialDates(trialEndsAt);
  return (
    <div className={bar} role="status">
      Teste até <span className="text-data">{ddmm(lastDay)}</span>
      {sub?.status === "trialing" ? <> · 1ª cobrança <span className="text-data">{ddmm(chargeDay)}</span> · </>
        : sub?.status === "canceled" ? <> · assinatura cancelada, sem cobrança · </>
        : <> · cadastre o cartão para continuar depois · </>}
      <Link href={sub?.status === "trialing" ? link : `${link}#trocar-plano`} className="font-semibold underline underline-offset-2">
        {sub?.status === "trialing" ? "Gerenciar" : sub?.status === "canceled" ? "Reativar" : "Cadastrar cartão"}
      </Link>
    </div>
  );
}
