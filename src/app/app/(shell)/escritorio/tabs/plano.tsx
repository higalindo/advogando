import Link from "next/link";
import { PLANS, brl, planOabLimit, planTotalCents, LIVE_SUB_STATUSES, type PlanCode } from "@/lib/plans";
import { dmy } from "@/components/app/bits";
import { ActionButton } from "@/components/app/action";
import { cancelSubscriptionAction } from "../../../actions";
import { Checkout, PixBox } from "../client";
import { NEGADO, type EscCtx } from "./types";

const STATUS_PG: Record<string, string> = { paid: "pago", pending: "aguardando", failed: "recusado", canceled: "cancelado", refunded: "estornado", chargedback: "contestado", processing: "processando" };

type SubView = { plan: string; extra_oabs: number; amount_cents: number; payment_method: string | null; status: string; current_period_end: string | null };

export async function PlanoTab({ ctx, semTeste }: { ctx: EscCtx; semTeste: boolean }) {
  const { supabase, office, role, perms } = ctx;
  if (!perms.has("plano.ver")) return <p className="text-sm text-muted">{NEGADO}</p>;
  const [{ data: subsData }, { data: pays }, { count: ativas }] = await Promise.all([
    supabase.from("subscriptions").select("plan, extra_oabs, amount_cents, payment_method, status, current_period_end").eq("office_id", office.id).order("created_at", { ascending: false }).limit(10),
    supabase.from("payments").select("id, amount_cents, method, status, paid_at, created_at, pix_qr_code, pix_qr_code_url, pix_expires_at").eq("office_id", office.id).order("created_at", { ascending: false }).limit(12),
    supabase.from("oabs").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("active", true),
  ]);
  const subs = (subsData ?? []) as SubView[];
  const live = subs.filter((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status));
  // Assinatura que vale hoje: a paga/ativa; senão a em atraso; senão a última cancelada (acesso até o fim do período).
  const sub = live.find((s) => s.status === "active" || s.status === "paid") ?? live.find((s) => s.status === "past_due") ?? subs.find((s) => s.status === "canceled") ?? null;
  const cardPending = live.some((s) => s.status === "pending" && s.payment_method === "credit_card");
  const pendingPix = (pays ?? []).find((p) => p.method === "pix" && p.status !== "paid" && p.status !== "canceled" && p.pix_qr_code && p.pix_expires_at && new Date(p.pix_expires_at) > new Date());
  const limite = planOabLimit(office.plan, office.extra_oabs);
  const noLimite = office.status === "active" && (ativas ?? 0) >= limite;
  const msLeft = office.trial_ends_at ? new Date(office.trial_ends_at).getTime() - Date.now() : 0;
  const diasTeste = Math.max(0, Math.ceil(msLeft / 86_400_000));
  const canceladaComAcesso = office.status === "active" && !live.some((s) => s.status === "active" || s.status === "paid" || s.status === "past_due") && sub?.status === "canceled";
  const situacao = office.status === "trialing"
    ? msLeft > 0 ? `Teste grátis: ${diasTeste === 1 ? "falta 1 dia" : `faltam ${diasTeste} dias`} (até ${dmy(office.trial_ends_at)})` : "Teste encerrado"
    : canceladaComAcesso ? `Assinatura cancelada${sub?.current_period_end ? `: acesso até ${dmy(sub.current_period_end)}` : ""}`
    : office.status === "active" ? `Plano ${PLANS[office.plan].name} ativo`
    : office.status === "past_due" ? "Pagamento pendente"
    : office.status === "canceled" ? "Assinatura cancelada" : subs.length ? "Acesso encerrado: pagamento não confirmado" : "Teste encerrado";
  const periodo = !sub?.current_period_end ? ""
    : sub.status === "active" || sub.status === "paid" ? ` · renova em ${dmy(sub.current_period_end)}`
    : sub.status === "past_due" ? ` · venceu em ${dmy(sub.current_period_end)}`
    : "";
  // E2E-14: o botão só aparece quando existe assinatura que ainda pode cobrar.
  const podeCancelar = role === "owner" && (office.status === "active" || office.status === "past_due") && live.length > 0;
  const gerencia = perms.has("plano.gerenciar");
  const checkout = <Checkout publicKey={process.env.NEXT_PUBLIC_PAGARME_PUBLIC_KEY ?? ""} currentPlan={office.plan as PlanCode} />;
  return (
    <div className="space-y-6">
      {semTeste && <p className="card border-warn bg-warn-50 p-4 text-sm">Este e-mail ou OAB já usou o teste grátis. Escolha um plano para ativar a captura.</p>}
      <div className="card flex flex-wrap items-center gap-4 p-5">
        <div className="flex-1">
          <p className="eyebrow">Situação</p>
          <p className="mt-1 text-lg font-bold">{situacao}</p>
          <p className="text-sm text-muted">
            {(ativas ?? 0)} de {limite} OAB(s) em uso · {brl(planTotalCents(office.plan, office.extra_oabs))}/mês
            {sub?.payment_method && sub.status !== "canceled" ? ` · ${sub.payment_method === "pix" ? "Pix" : "cartão"}` : ""}
            {periodo}
          </p>
          {office.status === "past_due" && <p className="mt-1 text-sm text-danger">Regularize o pagamento em poucos dias para não perder o acesso.</p>}
        </div>
        {podeCancelar && (
          <ActionButton action={cancelSubscriptionAction}
            confirm={office.status === "past_due" ? "Cancelar a assinatura? Como o pagamento está pendente, o escritório passa para modo leitura agora." : "Cancelar a assinatura? O acesso continua até o fim do período pago."}
            className="btn-ghost text-danger">Cancelar assinatura</ActionButton>
        )}
      </div>
      {cardPending && <p className="card p-4 text-sm" role="status">Pagamento no cartão em processamento. A confirmação costuma chegar em alguns minutos.</p>}
      {pendingPix && (
        <div className="card p-5">
          <h2 className="font-bold">Pix aguardando pagamento: {brl(pendingPix.amount_cents)}</h2>
          <PixBox qrCode={pendingPix.pix_qr_code!} qrCodeUrl={pendingPix.pix_qr_code_url} />
        </div>
      )}
      {/* E2E-16: "Troque de plano" (Captura/Equipe) aponta para #trocar-plano; a âncora existe em todas as situações. */}
      {office.status !== "active" && (
        <div id="trocar-plano" className="scroll-mt-24">
          {gerencia ? checkout : <p className="text-sm text-muted">Só quem gerencia o plano pode assinar. Avise um sócio.</p>}
        </div>
      )}
      {office.status === "active" && !gerencia && !noLimite && (
        <p id="trocar-plano" className="scroll-mt-24 text-sm text-muted">Só quem gerencia o plano pode trocá-lo. Avise um sócio.</p>
      )}
      {noLimite && (
        <p id={!gerencia ? "trocar-plano" : undefined} className="card scroll-mt-24 p-4 text-sm">
          Todas as OABs do plano estão em uso.{" "}
          {gerencia
            ? <>Para incluir mais, <a className="underline" href="#trocar-plano">{office.plan === "sede" ? "inclua OABs adicionais" : "troque de plano"}</a>.</>
            : "Para incluir mais, peça a um sócio para trocar de plano."}
        </p>
      )}
      {/* E2E-16: troca de plano pelo próprio escritório ativo. */}
      {office.status === "active" && gerencia && (
        <details id="trocar-plano" className="card scroll-mt-24 p-5" open={noLimite}>
          <summary className="cursor-pointer font-bold">Trocar de plano</summary>
          <p className="mt-2 text-sm text-muted">O novo plano começa quando o pagamento for confirmado. Nessa hora a assinatura atual é cancelada e os dias restantes dela não são devolvidos.</p>
          <div className="mt-4">{checkout}</div>
        </details>
      )}
      {pays?.length ? (
        <section aria-labelledby="h-pag">
          <h2 id="h-pag" className="mb-2 font-bold">Pagamentos</h2>
          <ul className="card divide-y divide-line text-sm">
            {pays.map((p) => (
              <li key={p.id} className="flex justify-between p-3">
                <span>{dmy(p.paid_at ?? p.created_at)} · {p.method === "pix" ? "Pix" : "Cartão"}</span>
                <span>{brl(p.amount_cents)} · <span className={p.status === "paid" ? "text-brand" : "text-muted"}>{STATUS_PG[p.status] ?? p.status}</span></span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-xs text-muted">Pagamentos processados pelo Pagar.me. Não guardamos o número do cartão. <Link className="underline" href="/termos">Termos</Link></p>
    </div>
  );
}
