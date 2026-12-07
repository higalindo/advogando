import Link from "@/components/link";
import {
  PLANS, brl, planOabLimit, planTotalCents, LIVE_SUB_STATUSES, allowsExtraOabs, normalizePlan,
  cancellationOutcome, cancellationMessage, canceledState, canceledStateText, reactivationStart, trialDates, brDay, ddmm,
  parseCycle, cycleName, cycleSuffix, annualSavingsCents, subscriptionGrantsAccess, subscriptionStartDate,
  modoOabExtra, extraOabCycleCents,
} from "@/lib/plans";
import { cardPreauthEnabled } from "@/lib/stripe";
import { TrocarParaAnual } from "@/components/app/stripe-cartao";
import { dmy, SectionHeader } from "@/components/app/bits";
import { Moeda } from "@/components/illustrations";
import { Checkout } from "../client";
import { CancelarAssinatura, ReativarAssinatura, OabsExtrasAssinatura } from "../plano-client";
import { NEGADO, type EscCtx } from "./types";

const STATUS_PG: Record<string, string> = { paid: "pago", pending: "aguardando", failed: "recusado", canceled: "cancelado", refunded: "estornado", chargedback: "contestado", processing: "processando" };

type SubView = {
  id: string; plan: string; extra_oabs: number; amount_cents: number; billing_cycle: string | null; payment_method: string | null; status: string;
  stripe_subscription_id: string | null;
  current_period_end: string | null; trial_ends_at: string | null; canceled_at: string | null; created_at: string | null;
  card_brand: string | null; card_last4: string | null;
};

/** Assinatura paga no cartão. A cortesia do admin (sem forma de pagamento, valor 0) é mostrada à parte. */
const isPaga = (s: SubView) => s.payment_method === "credit_card";
/** Cortesia do admin: sem forma de pagamento e sem assinatura na Stripe. */
const isCortesia = (s: SubView) => !s.payment_method && !s.stripe_subscription_id;

const cartao = (s: SubView | null | undefined) =>
  s?.card_last4 ? `cartão ${s.card_brand ? `${s.card_brand[0].toUpperCase()}${s.card_brand.slice(1).toLowerCase()} ` : ""}final ${s.card_last4}` : "cartão";

export async function PlanoTab({ ctx, semTeste }: { ctx: EscCtx; semTeste: boolean }) {
  const { supabase, office, role, perms } = ctx;
  if (!perms.has("plano.ver")) return <p className="text-sm text-muted">{NEGADO}</p>;
  const [{ data: subsData }, { data: pays }, { count: ativas }] = await Promise.all([
    supabase.from("subscriptions")
      .select("id, plan, extra_oabs, amount_cents, billing_cycle, payment_method, status, stripe_subscription_id, current_period_end, trial_ends_at, canceled_at, created_at, card_brand, card_last4")
      .eq("office_id", office.id).order("created_at", { ascending: false }).limit(10),
    supabase.from("payments").select("id, amount_cents, status, paid_at, created_at").eq("office_id", office.id).order("created_at", { ascending: false }).limit(12),
    supabase.from("oabs").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("active", true),
  ]);
  const subs = (subsData ?? []) as SubView[];
  const live = subs.filter((s) => (LIVE_SUB_STATUSES as readonly string[]).includes(s.status));
  const now: number = Date.now();
  // Assinatura PAGA que vale hoje (cartão): a ativa; senão a em atraso; senão a última cancelada (acesso até o fim do período).
  // A cortesia do admin não é assinatura paga: aparece à parte ("Cortesia até dd/mm/aaaa").
  const livePagas = live.filter(isPaga);
  const temPagaViva = livePagas.length > 0;
  // Assinaturas de cartão vivas que já cobraram (pagamento pago delas). As que nunca cobraram e esperam o fim da
  // cortesia/período ("agendadas") podem ser trocadas pelo formulário sem cobrança (mesma regra do /api/checkout).
  const idsCartao = livePagas.filter((s) => !!s.stripe_subscription_id).map((s) => s.id);
  const { data: pagosData } = idsCartao.length
    ? await supabase.from("payments").select("subscription_id").eq("office_id", office.id).eq("status", "paid").in("subscription_id", idsCartao)
    : { data: [] as { subscription_id: string | null }[] };
  const cobrou = new Set(((pagosData ?? []) as { subscription_id: string | null }[]).map((r) => r.subscription_id).filter((x): x is string => !!x));
  const isAgendada = (s: SubView) => isPaga(s) && !!s.stripe_subscription_id && !cobrou.has(s.id)
    && ((s.status === "active" && !!s.current_period_end && Date.parse(s.current_period_end) > now)
      || (s.status === "trialing" && office.status !== "trialing"));
  const agendadas = livePagas.filter(isAgendada);
  const pagasValendo = livePagas.filter((s) => !isAgendada(s) && s.status !== "pending" && s.status !== "future");
  const sub = livePagas.find((s) => s.status === "active" || s.status === "paid") ?? livePagas.find((s) => s.status === "past_due")
    ?? subs.find((s) => s.status === "canceled" && isPaga(s)) ?? null;
  const subTeste = live.find((s) => s.status === "trialing") ?? null;
  const cardPending = live.some((s) => s.status === "pending" && s.payment_method === "credit_card");
  // Cortesia vigente (sem forma de pagamento, fim no futuro; a "canceled" por engano também vale): a de fim mais distante.
  const cortesia = subs
    .filter((s) => isCortesia(s) && (s.status === "active" || s.status === "canceled") && !!s.current_period_end && Date.parse(s.current_period_end) > now)
    .sort((a, b) => Date.parse(b.current_period_end!) - Date.parse(a.current_period_end!))[0] ?? null;
  const mostraPago = !!sub && sub.status !== "canceled";
  // Ciclo da assinatura que vale hoje (sem coluna preenchida: mensal) e o valor de uma cobrança dele.
  const ciclo = parseCycle(mostraPago ? sub?.billing_cycle : cortesia?.billing_cycle ?? sub?.billing_cycle);
  const valorCiclo = sub && sub.status !== "canceled" && sub.amount_cents > 0 ? sub.amount_cents : planTotalCents(office.plan, office.extra_oabs, ciclo);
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
  // Cancelada/Reativar: só assinatura de cartão (a cortesia não é reativada pelo painel).
  const inputCartao = { ...input, subs: subs.filter(isPaga) };
  const cancelada = canceledState(inputCartao, now);
  const reativa = cancelada ? reactivationStart(inputCartao, now) : null;
  const fimCortesia = cortesia ? Date.parse(cortesia.current_period_end!) : NaN;
  // Reativar com cortesia vigente: a 1ª cobrança nunca cai antes do fim dela (mesma regra da ação).
  const reativaEm = reativa?.kind === "paid"
    ? new Date(Math.max(Date.parse(reativa.startAt), Number.isFinite(fimCortesia) ? fimCortesia : 0)).toISOString() : null;
  // Quando a próxima assinatura NÃO cobra hoje (mesma regra do /api/checkout):
  //  - com cortesia vigente: sempre, no maior fim entre a cortesia e o período já cobrado;
  //  - sem cortesia e sem assinatura de cartão valendo (as agendadas não contam): no fim do período pago de uma cancelada.
  const reativaPaga = reactivationStart(inputCartao, now);
  const fimsPagos = [
    ...(reativaPaga.kind === "paid" ? [Date.parse(reativaPaga.startAt)] : []),
    ...(cortesia ? pagasValendo.map((s) => (s.current_period_end ? Date.parse(s.current_period_end) : NaN)).filter((t) => Number.isFinite(t) && t > now) : []),
  ];
  const fimPago = fimsPagos.length ? Math.max(...fimsPagos) : NaN;
  const inicioPorCortesia = Number.isFinite(fimCortesia) && !(Number.isFinite(fimPago) && fimPago > fimCortesia);
  const inicioCalc = Number.isFinite(fimCortesia) ? new Date(Number.isFinite(fimPago) ? Math.max(fimCortesia, fimPago) : fimCortesia).toISOString()
    : !pagasValendo.length && reativaPaga.kind === "paid" ? reativaPaga.startAt : null;
  // A menos de 2 minutos do fim, o servidor cobra na hora (não dá para agendar).
  const inicioEm = inicioCalc && Date.parse(inicioCalc) - now >= 2 * 60_000 ? inicioCalc : null;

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
  // A cortesia sozinha não tem o que cancelar (ela segue até o fim).
  const podeCancelar = socio && gerencia && outcome.kind !== "none" && live.some((s) => !isCortesia(s));
  const preauth = cardPreauthEnabled();
  const checkout = <Checkout currentPlan={office.plan} currentCycle={ciclo} initialExtra={office.extra_oabs ?? 0} ativas={ativas ?? null} inicioEm={inicioEm} />;
  const checkoutTeste = <Checkout currentPlan={office.plan} currentCycle={subTeste ? parseCycle(subTeste.billing_cycle) : "monthly"} initialExtra={office.extra_oabs ?? 0} ativas={ativas ?? null} trial={{ endsAt: testeReservado ? null : office.trial_ends_at, preauth }} />;
  // Trocar do mensal para o anual: assinatura PAGA (cartão, na Stripe) mensal e vigente que JÁ COBROU, escritório
  // ativo, sem cancelamento e sem cortesia vigente. Durante a cortesia (ou com a assinatura só agendada), o anual é
  // escolhido no formulário abaixo, que agenda a 1ª cobrança sem cobrar hoje.
  const podeAnual = office.status === "active" && socio && gerencia && !cancelada && !cortesia && !!sub && isPaga(sub) && !!sub.stripe_subscription_id
    && cobrou.has(sub.id) && (sub.status === "active" || sub.status === "paid") && subscriptionGrantsAccess(sub, now) && parseCycle(sub.billing_cycle) === "monthly";
  const diaInicio = inicioEm ? subscriptionStartDate(inicioEm) : null;
  const planoSub = sub ? normalizePlan(sub.plan) : office.plan;
  const extraSub = sub && allowsExtraOabs(planoSub) ? sub.extra_oabs : 0;
  const planoTeste = subTeste ? normalizePlan(subTeste.plan) : office.plan;
  // OABs adicionais direto na assinatura do cartão (teste ou ativa e paga). Cortesia, sem cartão etc.: formulário.
  const oabExtra = modoOabExtra({
    officePlan: office.plan, officeStatus: office.status, trialEndsAt: office.trial_ends_at, subs,
    jaCobrou: (s) => cobrou.has((s as SubView).id),
  }, now);
  const subOab = oabExtra.sub as SubView | null;
  const oabsDireto = (oabExtra.modo === "teste" || oabExtra.modo === "ativa") && !!subOab && socio && gerencia;

  return (
    <div className="space-y-6">
      {semTeste && <p className="rounded-[14px] border border-warn/40 bg-warn-50 p-4 text-sm text-ink">Este escritório começa sem o teste grátis: o e-mail, o CPF/CNPJ, o cartão ou a OAB já usou o teste de 7 dias (cada um tem um teste só). Escolha um plano para ativar a captura: a primeira cobrança é feita na hora, no cartão.</p>}
      <div className="card flex flex-wrap items-center gap-5 p-6">
        <Moeda size={88} className="shrink-0 text-ink-2 max-sm:hidden" />
        <div className="min-w-0 flex-1">
          <p className="eyebrow">Situação do plano</p>
          <p className="mt-1.5 text-title-2 text-ink">{situacao}</p>
          {emTeste && subTeste && datas ? (
            <p className="text-small text-muted">
              Plano {PLANS[planoTeste].name} {cycleName(parseCycle(subTeste.billing_cycle))} · primeira cobrança de <span className="text-data">{brl(subTeste.amount_cents)}</span> em <span className="text-data">{ddmm(datas.chargeDay)}</span> no {cartao(subTeste)}.
              Cancele antes disso e nada é cobrado.
            </p>
          ) : (
            <p className="text-small text-muted">
              <span className="text-data">{(ativas ?? 0)} de {limite}</span> OAB(s) em uso
              {mostraPago || !cortesia ? <> · {cycleName(ciclo)} · <span className="text-data">{brl(valorCiclo)}</span>{cycleSuffix(ciclo)}</> : null}
              {mostraPago && sub?.payment_method ? ` · ${cartao(sub)}` : ""}
              {mostraPago ? periodo : ""}
            </p>
          )}
          {cortesia && <p className="text-small text-muted">Cortesia até <span className="text-data">{dmy(cortesia.current_period_end)}</span>{agendadas.length ? `. Depois dela, a assinatura no ${cartao(agendadas[0])} começa sozinha.` : pagasValendo.length || !gerencia ? "." : ": cadastre o cartão abaixo para seguir depois dela (a 1ª cobrança fica para o fim da cortesia)."}</p>}
          {office.status === "past_due" && <p className="mt-1 text-small text-danger">Regularize o pagamento em poucos dias para não perder o acesso.</p>}
        </div>
        {cancelada && reativa && reativa.kind !== "now" && socio && gerencia && (
          <ReativarAssinatura detalhe={reativa.kind === "trial"
            ? `Sem cobrança agora. A primeira será em ${ddmm(trialDates(reativa.startAt).chargeDay)}.`
            : `Sem cobrança em dobro. A próxima será em ${ddmm(brDay(reativaEm ?? reativa.startAt))}, fim do período já pago${reativaEm && reativaEm !== reativa.startAt ? " e da cortesia" : ""}.`} />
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
      {podeAnual && (
        <TrocarParaAnual valorAnoCents={planTotalCents(planoSub, extraSub, "annual")} economiaCents={annualSavingsCents(planoSub, extraSub)} final={sub?.card_last4 ?? null} />
      )}

      {oabsDireto && subOab ? (
        <OabsExtrasAssinatura atual={subOab.extra_oabs} incluidas={PLANS[normalizePlan(subOab.plan)].oabs} ativas={ativas ?? 0}
          unitCents={extraOabCycleCents(parseCycle(subOab.billing_cycle))} sufixo={cycleSuffix(parseCycle(subOab.billing_cycle))} teste={oabExtra.modo === "teste"} />
      ) : allowsExtraOabs(office.plan) ? <span id="oabs-adicionais" className="block scroll-mt-24" aria-hidden /> : null}

      {/* Teste grátis com cartão: começar (reservado ou teste antigo sem cartão) ou trocar cartão/plano durante o teste. */}
      {podeComecarTeste && (
        <div id="trocar-plano" className="scroll-mt-24 space-y-3">
          <div>
            <h2 className="text-heading text-ink">{testeReservado ? "Comece seus 7 dias grátis" : "Cadastre o cartão para continuar depois do teste"}</h2>
            <p className="mt-1 text-body text-ink-2">{testeReservado
              ? "Cadastre o cartão para começar os 7 dias grátis; a primeira cobrança é só no 8º dia. Até lá o escritório fica em modo leitura, e você cancela em 1 clique antes da cobrança."
              : "Nada é cobrado agora; a primeira cobrança é só no dia seguinte ao fim do teste, e você cancela em 1 clique antes disso."}</p>
          </div>
          {gerencia ? checkoutTeste : <p className="text-sm text-muted">Só quem gerencia o plano pode cadastrar o cartão. Avise um(a) sócio(a).</p>}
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
          {gerencia ? checkout : <p className="text-sm text-muted">Só quem gerencia o plano pode assinar. Avise um(a) sócio(a).</p>}
        </div>
      )}
      {office.status === "trialing" && !emTeste && !testeReservado && (
        <div id="trocar-plano" className="scroll-mt-24">
          {gerencia ? checkout : <p className="text-sm text-muted">Só quem gerencia o plano pode assinar. Avise um(a) sócio(a).</p>}
        </div>
      )}
      {office.status === "active" && !gerencia && !noLimite && (
        <p id="trocar-plano" className="scroll-mt-24 text-sm text-muted">Só quem gerencia o plano pode trocá-lo. Avise um(a) sócio(a).</p>
      )}
      {noLimite && (
        <p id={!gerencia ? "trocar-plano" : undefined} className="card scroll-mt-24 p-4 text-sm">
          Todas as OABs do plano estão em uso.{" "}
          {gerencia
            ? <>Para incluir mais, <a className="underline" href={oabsDireto ? "#oabs-adicionais" : "#trocar-plano"}>{allowsExtraOabs(office.plan) ? "inclua OABs adicionais" : "troque de plano"}</a>.</>
            : "Para incluir mais, peça a um(a) sócio(a) para trocar de plano."}
        </p>
      )}
      {/* E2E-16: troca de plano pelo próprio escritório ativo. */}
      {office.status === "active" && gerencia && (
        <details id="trocar-plano" className="card scroll-mt-24 p-5" open={noLimite}>
          <summary className="cursor-pointer text-heading text-ink">{cortesia && !pagasValendo.length && !agendadas.length ? "Cadastrar cartão para depois da cortesia" : cancelada ? "Assinar de novo, com outro plano ou cartão" : "Trocar de plano, ciclo ou cartão"}</summary>
          <p className="mt-2 text-sm text-muted">{diaInicio
            ? `Sem cobrança hoje. O plano escolhido passa a valer em ${ddmm(diaInicio)}, no fim ${inicioPorCortesia ? "da cortesia" : "do período já pago"}, com a 1ª cobrança no cartão. Até lá, nada muda.`
            : "O novo plano começa quando o pagamento for confirmado. Nessa hora a assinatura atual é cancelada e os dias restantes dela não são devolvidos."}
            {temPagaViva ? " Mesmo plano, OABs e ciclo: só o cartão é trocado, sem cobrança." : ""}</p>
          <div className="mt-4">{checkout}</div>
        </details>
      )}
      {pays?.length ? (
        <section aria-labelledby="h-pag">
          <SectionHeader id="h-pag" title="Pagamentos" count={pays.length} />
          <ul className="card divide-y divide-line text-sm">
            {pays.map((p) => (
              <li key={p.id} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5">
                <span><span className="text-data">{dmy(p.paid_at ?? p.created_at)}</span> · Cartão</span>
                <span><span className="text-data text-ink">{brl(p.amount_cents)}</span> · <span className={`badge ${p.status === "paid" ? "border-success/30 bg-success-50 text-success-700" : "border-line bg-sunken text-muted"}`}>{STATUS_PG[p.status] ?? p.status}</span></span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-small text-muted">Pagamentos processados pela Stripe. Não guardamos o número do cartão. Pediu o cancelamento até 7 dias depois da primeira cobrança? Fale com o suporte para o reembolso. <Link className="underline" href="/termos#assinatura">Termos</Link></p>
    </div>
  );
}
