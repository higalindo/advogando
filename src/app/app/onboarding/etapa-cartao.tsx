"use client";
import { useEffect, useRef, useState } from "react";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { CalendarCheck, Loader2, Lock, ShieldCheck } from "lucide-react";
import {
  PLANS, brl, planTotalCents, trialDates, trialEndsAtFrom, ddmm, cycleName, cycleSuffix, type PlanCode, type BillingCycle,
} from "@/lib/plans";
import { track } from "@/components/tracking";
import { useCartaoStripe, CartaoStripe, concluirAutenticacao, postJson, STRIPE_PK, SEM_PAGAMENTO_MSG } from "@/components/app/stripe-cartao";
import { isValidCPF, isValidCNPJ, maskCPF, maskCNPJ, onlyDigits } from "@/lib/doc";

/**
 * Etapa 2 do cadastro: o cartão de crédito para a cobrança depois do teste (mesmo fluxo de Escritório › Plano:
 * SetupIntent + Stripe Elements + POST /api/checkout com trial=true; o número do cartão vai direto para a Stripe).
 * Só avança com o cartão validado. Sem teste disponível (e-mail, CPF/CNPJ ou cartão já usados), assina com a
 * cobrança hoje. Depois do cartão, a etapa do escritório abre sozinha (o servidor confere de novo).
 */
export function EtapaCartao({ plan, extra, cycle, comTeste: testeDisponivel, preauth, emProcessamento = false, embutido }: {
  plan: PlanCode; extra: number; cycle: BillingCycle;
  /** O rascunho ainda tem o teste grátis reservado. */
  comTeste: boolean;
  /** Validação de R$ 1,00 (cancelada na hora) ligada no servidor. */
  preauth: boolean;
  /** Há uma tentativa de cobrança ainda não confirmada (ex.: confirmação do banco aberta e não concluída). */
  emProcessamento?: boolean;
  /**
   * Dentro da etapa do escritório (OAB que já teve o teste, quando o banco pediu confirmação ou recusou a cobrança
   * feita pelo servidor): só o formulário, assinando com a cobrança hoje; ao terminar, chama onPronto.
   */
  embutido?: { onPronto: (texto: string) => void };
}) {
  const router = useRouter();
  const cartao = useCartaoStripe();
  const trava = useRef(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [docErr, setDocErr] = useState<string | null>(null);
  const [doc, setDoc] = useState("");
  // Teste recusado (CPF/CNPJ ou cartão já usados): oferece assinar com cobrança hoje, reaproveitando o cartão salvo.
  const [semTeste, setSemTeste] = useState<{ msg: string; setupIntentId?: string } | null>(null);
  const [forcarSemTeste, setForcarSemTeste] = useState(!testeDisponivel || !!embutido);
  const [pronto, setPronto] = useState<string | null>(null);
  const [pendente, setPendente] = useState(false);
  const comTeste = testeDisponivel && !forcarSemTeste && !embutido;
  const total = planTotalCents(plan, extra, cycle);
  const datas = trialDates(trialEndsAtFrom());
  const plano = `${PLANS[plan].name} ${cycleName(cycle)}`;
  const formOk = cartao.estado === "pronto";

  useEffect(() => { if (!embutido) track("InitiateCheckout", { value: total / 100, currency: "BRL" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Cartão resolvido: a próxima etapa abre (o servidor decide a etapa de novo). */
  function seguir(texto: string) {
    if (embutido) { embutido.onPronto(texto); return; }
    setPronto(texto);
    setTimeout(() => { router.replace("/app/onboarding"); router.refresh(); }, 900);
  }

  // Pagamento em confirmação: o servidor só troca de etapa quando o banco aprova, então consulta de novo.
  useEffect(() => {
    if (!pronto || !pendente) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [pronto, pendente, router]);

  async function enviar(opts: { semTeste?: boolean; setupIntentId?: string } = {}) {
    if (trava.current) return;
    setErr(null);
    const docD = onlyDigits(doc);
    if (!(docD.length === 11 ? isValidCPF(docD) : docD.length === 14 ? isValidCNPJ(docD) : false)) {
      setDocErr("CPF ou CNPJ inválido. Confira os números.");
      document.getElementById("ck-doc")?.focus();
      return;
    }
    setDocErr(null);
    const api = cartao.api.current;
    if (!STRIPE_PK) { setErr(SEM_PAGAMENTO_MSG); return; }
    if (!api || !formOk) { setErr("Aguarde o formulário do cartão carregar."); return; }
    const testeAgora = comTeste && !opts.semTeste;
    const base = { plan, extraOabs: extra, cycle, trial: testeAgora, document: docD };
    trava.current = true;
    setBusy(true);
    let foi = false;
    try {
      const { stripe, elements } = api;
      let setupIntentId = opts.setupIntentId;
      if (!setupIntentId) {
        // 1. Confere os campos do cartão; 2. prepara o SetupIntent no servidor; 3. a Stripe salva o cartão (3DS se o banco pedir).
        const { error: campos } = await elements.submit();
        if (campos) throw new Error(campos.message || "Confira os dados do cartão.");
        const r = await postJson("/api/checkout/intent", base);
        if (!r.ok) {
          if (r.status === 409 && r.j.code === "trial_used") {
            setForcarSemTeste(true);
            setSemTeste({ msg: String(r.j.error ?? "O teste grátis já foi usado.") });
            return;
          }
          throw new Error(String(r.j.error ?? "Não foi possível iniciar o pagamento. Tente de novo."));
        }
        const { error: falha, setupIntent } = await stripe.confirmSetup({
          elements, clientSecret: String(r.j.clientSecret ?? ""), confirmParams: { return_url: window.location.href }, redirect: "if_required",
        });
        if (falha) throw new Error(falha.message || "O cartão não foi aceito. Confira os dados ou use outro cartão.");
        if (!setupIntent?.id || setupIntent.status !== "succeeded") throw new Error("O cartão ainda não foi confirmado. Tente de novo.");
        setupIntentId = setupIntent.id;
      }
      // 4. Começa o teste (validação do cartão no servidor) ou assina com a cobrança na hora.
      const f = await postJson("/api/checkout", { ...base, setupIntentId });
      if (!f.ok) {
        if (f.status === 409 && f.j.code === "trial_used") {
          setForcarSemTeste(true);
          setSemTeste({ msg: String(f.j.error ?? "O teste grátis já foi usado."), setupIntentId });
          return;
        }
        throw new Error(String(f.j.error ?? "Cartão não validado. Tente de novo."));
      }
      let status = String(f.j.status ?? "");
      // 5. O banco pediu autenticação para a cobrança: modal da Stripe e conferência no servidor.
      if (status === "action") status = await concluirAutenticacao(stripe, String(f.j.clientSecret ?? ""), String(f.j.subscriptionId ?? ""));
      if (status === "trialing") {
        const d = trialDates(String(f.j.trialEndsAt ?? trialEndsAtFrom().toISOString()));
        track("StartTrial", { value: 0, currency: "BRL", predicted_ltv: total / 100 });
        foi = true;
        seguir(`Cartão validado. Teste grátis até ${ddmm(d.lastDay)}; a 1ª cobrança, de ${brl(total)}, será em ${ddmm(d.chargeDay)}.`);
      } else if (status === "active") {
        track("Purchase", { value: total / 100, currency: "BRL", method: "credit_card" });
        foi = true;
        seguir(`Pagamento aprovado: ${brl(total)} no cartão. Plano ${plano} ativo.`);
      } else if (status === "pending" || status === "scheduled" || status === "card_updated") {
        foi = true;
        if (status === "pending" && !embutido) setPendente(true);
        seguir(status === "pending"
          ? "Cartão enviado. O pagamento está em confirmação: a próxima etapa abre assim que ele for aprovado (costuma levar alguns minutos)."
          : String(f.j.message ?? "Cartão cadastrado."));
      } else {
        throw new Error("Resposta inesperada do pagamento. Recarregue a página para ver a situação.");
      }
      setSemTeste(null);
    } catch (e) {
      // O cartão salvo não é reaproveitado depois de uma recusa (a mesma chave devolveria a tentativa encerrada).
      setSemTeste((s) => (s?.setupIntentId ? { msg: s.msg } : s));
      setErr(e instanceof Error && e.message ? e.message : "Cartão não validado. Tente de novo.");
    } finally {
      trava.current = false;
      if (!foi) setBusy(false);
    }
  }

  if (pronto) {
    return (
      <div className="card p-6 sm:p-7" role="status">
        <p className="eyebrow">Etapa 2 de 3{pendente ? "" : " · Concluída"}</p>
        <h1 className="mt-2 text-title-2 text-ink">{pendente ? "Pagamento em confirmação" : "Cartão cadastrado"}</h1>
        <p className="mt-2 text-body text-ink-2">{pronto}</p>
        <p className="mt-4 flex items-center gap-2 text-small text-muted"><Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> {pendente ? "Aguardando a confirmação do banco… Se demorar, recarregue a página." : "Abrindo os dados do escritório…"}</p>
      </div>
    );
  }

  const formulario = (
    <form onSubmit={(e) => { e.preventDefault(); void enviar(forcarSemTeste ? { semTeste: true } : {}); }} noValidate className="card mt-4 space-y-4 p-5 sm:p-6">
      <p id="ck-cartao-t" className="flex items-center gap-2 text-heading text-ink"><Lock className="size-4 text-muted" aria-hidden /> Cartão de crédito</p>
      <CartaoStripe cartao={cartao} rotuloId="ck-cartao-t" />
      <div>
        <label className="label" htmlFor="ck-doc">CPF ou CNPJ do titular do cartão</label>
        <input id="ck-doc" name="document" required inputMode="numeric" autoComplete="off" maxLength={18} className="input mono"
          value={doc} disabled={busy} aria-invalid={!!docErr} aria-describedby={docErr ? "ck-doc-erro" : "ck-doc-h"}
          onChange={(e) => {
            const d = onlyDigits(e.target.value).slice(0, 14);
            setDoc(d.length <= 11 ? maskCPF(d) : maskCNPJ(d));
            if (docErr) setDocErr(null);
          }} />
        {docErr ? <p id="ck-doc-erro" className="mt-1 text-small text-danger">{docErr}</p> : <p id="ck-doc-h" className="hint">Pedido pela Stripe para emitir a cobrança no nome certo.</p>}
      </div>
      <div aria-live="polite">
        {err && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err}</p>}
        {semTeste && (
          <div role="alert" className="space-y-3 rounded-lg border border-warn/40 bg-warn-50 px-3 py-3 text-sm text-ink">
            <p>{semTeste.msg}</p>
            <button type="button" className="btn-primary" disabled={busy || !formOk}
              onClick={() => { setForcarSemTeste(true); void enviar({ semTeste: true, setupIntentId: semTeste.setupIntentId }); }}>
              {busy ? "Processando…" : `Assinar com cobrança hoje: ${brl(total)}`}
            </button>
          </div>
        )}
      </div>
      <button className="btn-brand w-full py-3" disabled={busy || !formOk} aria-busy={busy}>
        {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Validando o cartão…</> : comTeste ? "Validar cartão e começar 7 dias grátis" : `Assinar por ${brl(total)}${cycleSuffix(cycle)}`}
      </button>
      <p className="flex items-start justify-center gap-1.5 text-center text-small text-muted"><ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> O cartão é guardado pela Stripe, não por nós. Sem fidelidade.</p>
    </form>
  );

  const aviso = emProcessamento && (
    <p role="status" className="mt-4 rounded-[14px] border border-info/25 bg-info-50 p-4 text-small text-ink">
      Há um pagamento deste escritório aguardando confirmação. Se você já confirmou no app do banco, aguarde alguns minutos e
      recarregue a página. Se fechou a confirmação sem concluir, pode tentar de novo abaixo (nada foi cobrado).
    </p>
  );

  if (embutido) {
    return (
      <div className="mt-3 space-y-3">
        <p className="rounded-[12px] border border-warn/40 bg-warn-50 p-3.5 text-small text-ink">
          Assinatura do plano {plano} com cobrança hoje de <strong className="text-data">{brl(total)}</strong>{cycle === "annual" ? ", pelos próximos 12 meses" : ", e depois todo mês"}.
          O teste grátis termina quando o pagamento for aprovado. Sem fidelidade.
        </p>
        {formulario}
      </div>
    );
  }

  return (
    <div>
      <p className="eyebrow">Etapa 2 de 3</p>
      <h1 className="mt-2 text-title-1 text-ink">{comTeste ? "Cadastre o cartão para os 7 dias grátis" : "Cadastre o cartão para assinar"}</h1>
      <p className="mt-1.5 font-voice text-[1.125rem] leading-[1.625rem]">{comTeste ? "Nada é cobrado hoje. Sem fidelidade: cancele quando quiser." : "Sem fidelidade: cancele quando quiser."}</p>

      <div className="card mt-6 flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <p className="text-overline text-muted">Plano escolhido</p>
          <p className="mt-0.5 text-ui font-semibold text-ink">{plano} · <span className="text-data">{brl(total)}{cycleSuffix(cycle)}</span></p>
          <p className="text-caption text-muted">{PLANS[plan].oabs === 1 ? "1 OAB monitorada" : `Até ${PLANS[plan].oabs + extra} OABs monitoradas`} · usuários ilimitados</p>
        </div>
        <Link href="/app/onboarding?etapa=plano" className="btn-ghost px-4 py-2 text-sm" aria-disabled={busy}>Trocar plano</Link>
      </div>

      {aviso}
      {comTeste ? (
        <section aria-labelledby="quando-t" className="mt-4 rounded-[14px] border border-brand/25 bg-brand-50 p-4 sm:p-5">
          <h2 id="quando-t" className="flex items-center gap-2 text-heading text-ink"><CalendarCheck className="size-5 text-brand-700" aria-hidden /> Nada é cobrado hoje</h2>
          <ul className="mt-2.5 space-y-1.5 text-small text-ink-2">
            <li>Teste grátis de 7 dias, até <strong className="text-data text-ink">{ddmm(datas.lastDay)}</strong>, com tudo liberado.</li>
            <li>1ª cobrança em <strong className="text-data text-ink">{ddmm(datas.chargeDay)}</strong>: <strong className="text-data text-ink">{brl(total)}</strong>{cycle === "annual" ? " (o ano todo)" : ", e depois todo mês"}, automática no cartão.</li>
            <li>Não quer continuar? Cancele em 1 clique até {ddmm(datas.lastDay)} (no cadastro ou, depois, em Escritório › Plano) e nada é cobrado.</li>
          </ul>
          {preauth && <p className="mt-2.5 text-caption text-muted">Para validar o cartão, fazemos agora uma autorização de R$ 1,00, cancelada na hora (não vira cobrança).</p>}
        </section>
      ) : (
        <section className="mt-4 rounded-[14px] border border-warn/40 bg-warn-50 p-4 text-small text-ink sm:p-5">
          {testeDisponivel
            ? <>Assinatura sem o teste grátis: cobrança hoje de <strong className="text-data">{brl(total)}</strong>{cycle === "annual" ? ", pelos próximos 12 meses." : ", e depois todo mês."}</>
            : <>Este e-mail já usou o teste grátis de 7 dias (cada pessoa tem um teste só). A assinatura começa hoje: cobrança de <strong className="text-data">{brl(total)}</strong>{cycle === "annual" ? ", pelos próximos 12 meses." : ", e depois todo mês."}</>}
        </section>
      )}

      {formulario}
    </div>
  );
}
