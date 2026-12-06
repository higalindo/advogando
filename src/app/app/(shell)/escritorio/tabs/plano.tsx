import Link from "next/link";
import {
  PLANS, brl, planOabLimit, planTotalCents, LIVE_SUB_STATUSES, allowsExtraOabs, normalizePlan,
  cancellationOutcome, cancellationMessage, canceledState, canceledStateText, reactivationStart, trialDates, brDay, ddmm,
} from "@/lib/plans";
import { dmy, SectionHeader } from "@/components/app/bits";
import { Moeda } from "@/components/illustrations";
import { Checkout, PixBox } from "../client";
import { CancelarAssinatura, ReativarAssinatura } from "../plano-client";
import { NEGADO, type EscCtx } from "./types";

const STATUS_PG: Record<string, string> = { paid: "pago", pending: "aguardando", failed: "recusado", canceled: "cancelado", refunded: "estornado", chargedback: "contestado", processing: "processando" };

type SubView = {
  plan: string; extra_oabs: number; amount_cents: number; payment_method: string | null; status: string;
  current_period_end: string | null; trial_ends_at: string | null; canceled_at: string | null;
  card_brand: string | null; card_last4: string | null;
};

const cartao = (s: SubView | null | undefined) =>
  s?.card_last4 ? `cartão ${s.card_brand ? `${s.card_brand[0].toUpperCase()}${s.card_brand.slice(1).toLowerCase()} ` : ""}final ${s.card_last4}` : "cartão";

export async function PlanoTab({ ctx, semTeste }: { ctx: EscCtx; semTeste: boolean }) {
  const { supabase, office, role, perms } = ctx;
  if (!perms.has("plano.ver")) return <p className="text-sm text-muted">{NEGADO}</p>;
  const [{ data: subsData }, { data: pays }, { count: ativas }] = await Promise.all([
    supabase.from("subscriptions")
      .select("plan, extra_oabs, amount_cents, payment_method, status, current_period_end, trial_ends_at, canceled_at, card_brand, card_last4")
      .eq("office_id", office.id).order("created_at", { ascending: false }).limit(10),
    supabase.from("payments").select("id, amount_cents, method, status, paid_at, created_at, pix_qr_code, pix_qr_code_url, pix_expires_at").eq("office_id", office.id).order("created_at", { ascending: false }).limit(12),
    supabase.from("oabs").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("active", true),
  ]);
  const subs = (subsData ?? []) as SubView[];
  const live = subs.filter((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status));
  const now = Date.now();
  // Assinatura que vale hoje: a paga/ativa; senão a em atraso; senão a última cancelada (acesso até o fim do período).
  const sub = live.find((s) => s.status === "active" || s.status === "paid") ?? live.find((s) => s.status === "past_due") ?? subs.find((s) => s.status === "canceled") ?? null;
  const subTeste = live.find((s) => s.status === "trialing") ?? null;
  const cardPending = live.some((s) => s.status === "pending" && s.payment_method === "credit_card");
  const pendingPix = (pays ?? []).find((p) => p.method === "pix" && p.status !== "paid" && p.status !== "canceled" && p.pix_qr_code && p.pix_expires_at && new Date(p.pix_expires_at) > new Date());
  const limite = planOabLimit(office.plan, office.extra_oabs);
  const noLimite = office.status === "active" && (ativas ?? 0) >= limite;

  // Teste grátis: reservado (sem cartão, ainda não começou), em andamento (com ou sem cartão) ou encerrado.
  const fimTeste = office.trial_ends_at ? Date.parse(office.trial_ends_at) : NaN;
  const testeReservado = office.status === "trialing" && !Number.isFinite(fimTeste);
  const emTeste = office.status === "trialing" && Number.isFinite(fimTeste) && fimTeste > now;
  const podeComecarTeste = testeReservado || (emTeste && !subTeste && !live.length);
  const datas = emTeste ? trialDates(office.trial_ends_at!) : null;

  const input = { officeStatus: office.status, trialEndsAt: office.trial_ends_at, subs };
  const outcome = cancellationOutcome(input, now);
  const cancelada = canceledState(input, now);
  const reativa = cancelada ? reactivationStart(input, now) : null;

  const situacao = testeReservado ? "Teste grátis reservado: cadastre o cartão para começar"
    : cancelada ? canceledStateText(cancelada)
    : emTeste ? `Teste grátis até ${ddmm(datas!.lastDay)}`
    : office.status === "trialing" ? "Teste encerrado"
    : office.status === "active" ? `Plano ${PLANS[office.plan].name} ativo`
    : office.status === "past_due" ? "Pagamento pendente"
    : office.status === "canceled" ? "Assinatura cancelada" : subs.length ? "Acesso encerrado: pagamento não confirmado" : "Teste encerrado";
  const periodo = !sub?.current_period_end || cancelada ? ""
    : sub.status === "active" || sub.status === "paid" ? ` · renova em ${dmy(sub.current_period_end)}`
    : sub.status === "past_due" ? ` · venceu em ${dmy(sub.current_period_end)}`
    : "";
  // Cancelar: só sócios com "plano.gerenciar", e só quando existe assinatura que ainda pode cobrar.
  const gerencia = perms.has("plano.gerenciar");
  const socio = role === "owner" || role === "admin";
  const podeCancelar = socio && gerencia && outcome.kind !== "none";
  const publicKey = process.env.NEXT_PUBLIC_PAGARME_PUBLIC_KEY ?? "";
  const preauth = (process.env.PAGARME_CARD_PREAUTH ?? "1").trim() !== "0";
  const checkout = <Checkout publicKey={publicKey} currentPlan={office.plan} initialExtra={office.extra_oabs ?? 0} ativas={ativas ?? null} />;
  const checkoutTeste = <Checkout publicKey={publicKey} currentPlan={office.plan} initialExtra={office.extra_oabs ?? 0} ativas={ativas ?? null} trial={{ endsAt: testeReservado ? null : office.trial_ends_at, preauth }} />;
  const planoTeste = subTeste ? normalizePlan(subTeste.plan) : office.plan;

  return (
    <div className="space-y-6">
      {semTeste && <p className="rounded-[14px] border border-warn/40 bg-warn-50 p-4 text-sm text-ink">Este e-mail, CPF/CNPJ ou cartão já usou o teste grátis. Escolha um plano para ativar a captura.</p>}
      <div className="card flex flex-wrap items-center gap-5 p-6">
        <Moeda size={88} className="shrink-0 text-ink-2 max-sm:hidden" />
        <div className="min-w-0 flex-1">
          <p className="eyebrow">Situação do plano</p>
          <p className="mt-1.5 text-title-2 text-ink">{situacao}</p>
          {emTeste && subTeste && datas ? (
            <p className="text-small text-muted">
              Plano {PLANS[planoTeste].name} · primeira cobrança de <span className="text-data">{brl(subTeste.amount_cents)}</span> em <span className="text-data">{ddmm(datas.chargeDay)}</span> no {cartao(subTeste)}.
              Cancele antes disso e nada é cobrado.
            </p>
          ) : (
            <p className="text-small text-muted">
              <span className="text-data">{(ativas ?? 0)} de {limite}</span> OAB(s) em uso · <span className="text-data">{brl(planTotalCents(office.plan, office.extra_oabs))}</span>/mês
              {sub?.payment_method && sub.status !== "canceled" ? ` · ${sub.payment_method === "pix" ? "Pix" : cartao(sub)}` : ""}
              {periodo}
            </p>
          )}
          {office.status === "past_due" && <p className="mt-1 text-small text-danger">Regularize o pagamento em poucos dias para não perder o acesso.</p>}
        </div>
        {cancelada && reativa && reativa.kind !== "now" && socio && gerencia && (
          <ReativarAssinatura detalhe={reativa.kind === "trial"
            ? `Sem cobrança agora. A primeira será em ${ddmm(trialDates(reativa.startAt).chargeDay)}.`
            : `Sem cobrança em dobro. A próxima será em ${ddmm(brDay(reativa.startAt))}, fim do período já pago.`} />
        )}
      </div>

      {podeCancelar && (
        <div id="cancelar" className="scroll-mt-24">
          <CancelarAssinatura consequencia={cancellationMessage(outcome)} />
        </div>
      )}
      {!podeCancelar && outcome.kind !== "none" && !(socio && gerencia) && (
        <p id="cancelar" className="scroll-mt-24 text-small text-muted">Só sócios que gerenciam o plano podem cancelar a assinatura.</p>
      )}

      {cardPending && <p className="card p-4 text-sm" role="status">Pagamento no cartão em processamento. A confirmação costuma chegar em alguns minutos.</p>}
      {pendingPix && (
        <div className="card p-5">
          <h2 className="text-heading text-ink">Pix aguardando pagamento: <span className="font-mono tabular-nums">{brl(pendingPix.amount_cents)}</span></h2>
          <PixBox qrCode={pendingPix.pix_qr_code!} qrCodeUrl={pendingPix.pix_qr_code_url} />
        </div>
      )}

      {/* Teste grátis com cartão: começar (reservado ou teste antigo sem cartão) ou trocar cartão/plano durante o teste. */}
      {podeComecarTeste && (
        <div id="trocar-plano" className="scroll-mt-24 space-y-3">
          <div>
            <h2 className="text-heading text-ink">{testeReservado ? "Comece seus 7 dias grátis" : "Cadastre o cartão para continuar depois do teste"}</h2>
            <p className="mt-1 text-body text-ink-2">{testeReservado
              ? "Cadastre o cartão para começar os 7 dias grátis; a primeira cobrança é só no 8º dia. Até lá o escritório fica em modo leitura, e você cancela em 1 clique antes da cobrança."
              : "Nada é cobrado agora; a primeira cobrança é só no dia seguinte ao fim do teste, e você cancela em 1 clique antes disso."}</p>
          </div>
          {gerencia ? checkoutTeste : <p className="text-sm text-muted">Só quem gerencia o plano pode cadastrar o cartão. Avise um sócio.</p>}
        </div>
      )}
      {emTeste && subTeste && gerencia && (
        <details id="trocar-plano" className="card scroll-mt-24 p-5">
          <summary className="cursor-pointer text-heading text-ink">Trocar cartão ou plano</summary>
          <p className="mt-2 text-small text-muted">O teste continua até {ddmm(datas!.lastDay)}. A primeira cobrança passa a ser no novo cartão e no novo plano.</p>
          <div className="mt-4">{checkoutTeste}</div>
        </details>
      )}

      {/* E2E-16: "Troque de plano" (Captura/Equipe) aponta para #trocar-plano; a âncora existe em todas as situações. */}
      {office.status !== "active" && office.status !== "trialing" && (
        <div id="trocar-plano" className="scroll-mt-24">
          {gerencia ? checkout : <p className="text-sm text-muted">Só quem gerencia o plano pode assinar. Avise um sócio.</p>}
        </div>
      )}
      {office.status === "trialing" && !emTeste && !testeReservado && (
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
            ? <>Para incluir mais, <a className="underline" href="#trocar-plano">{allowsExtraOabs(office.plan) ? "inclua OABs adicionais" : "troque de plano"}</a>.</>
            : "Para incluir mais, peça a um sócio para trocar de plano."}
        </p>
      )}
      {/* E2E-16: troca de plano pelo próprio escritório ativo. */}
      {office.status === "active" && gerencia && (
        <details id="trocar-plano" className="card scroll-mt-24 p-5" open={noLimite}>
          <summary className="cursor-pointer text-heading text-ink">{cancelada ? "Assinar de novo, com outro plano ou forma de pagamento" : "Trocar de plano"}</summary>
          <p className="mt-2 text-sm text-muted">O novo plano começa quando o pagamento for confirmado. Nessa hora a assinatura atual é cancelada e os dias restantes dela não são devolvidos.</p>
          <div className="mt-4">{checkout}</div>
        </details>
      )}
      {pays?.length ? (
        <section aria-labelledby="h-pag">
          <SectionHeader id="h-pag" title="Pagamentos" count={pays.length} />
          <ul className="card divide-y divide-line text-sm">
            {pays.map((p) => (
              <li key={p.id} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5">
                <span><span className="text-data">{dmy(p.paid_at ?? p.created_at)}</span> · {p.method === "pix" ? "Pix" : "Cartão"}</span>
                <span><span className="text-data text-ink">{brl(p.amount_cents)}</span> · <span className={`badge ${p.status === "paid" ? "border-success/30 bg-success-50 text-success-700" : "border-line bg-sunken text-muted"}`}>{STATUS_PG[p.status] ?? p.status}</span></span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-small text-muted">Pagamentos processados pelo Pagar.me. Não guardamos o número do cartão. Pediu o cancelamento até 7 dias depois da primeira cobrança? Fale com o suporte para o reembolso. <Link className="underline" href="/termos#assinatura">Termos</Link></p>
    </div>
  );
}
