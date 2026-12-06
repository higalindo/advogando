"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import {
  PLANS, brl, planTotalCents, planOabLimit, EXTRA_OAB_CENTS, allowsExtraOabs, trialDates, trialEndsAtFrom, ddmm,
  annualSavingsCents, cycleName, cycleSuffix, ANNUAL_FREE_MONTHS, ANNUAL_MONTHS_CHARGED, subscriptionStartDate,
  type PlanCode, type BillingCycle,
} from "@/lib/plans";
import { track } from "@/components/tracking";
import { useCartaoStripe, CartaoStripe, concluirAutenticacao, postJson, STRIPE_PK, SEM_PAGAMENTO_MSG } from "@/components/app/stripe-cartao";
import { CidadeUf } from "@/components/cidade-uf";
import { separarCidadeUf } from "@/lib/municipios";
import { isValidCPF, isValidCNPJ, maskCPF, maskCNPJ, onlyDigits } from "@/lib/doc";
import { savePushSubscription, updateMetaDias } from "../../actions";
import { updateOfficeProfile, setOabOwner, updateAiSettings, updateProfilePrefs, buscarPublicacoesAgora, updateOfficeSettingsBlock } from "../../_actions/escritorio";
import type { AiSettings, ProfilePrefs } from "./lib";

/* ---------------- Foco inicial ---------------- */

/**
 * Ao abrir a parte pela URL (ex.: "+ Novo › OAB monitorada"), leva o foco ao primeiro campo do formulário.
 * Só age se o foco estiver solto no <body>: não rouba o foco de quem clicou numa aba ou num campo.
 */
export function FocoInicial({ id }: { id: string }) {
  useEffect(() => {
    const focar = () => {
      const a = document.activeElement;
      // Foco "solto": no <body> ou num item do menu "+ Novo" que acabou de fechar (o navegador ainda não o tirou de lá).
      if (a && a !== document.body && !a.closest("details:not([open])")) return;
      const el = document.getElementById(id);
      if (!el) return;
      // No celular o formulário fica abaixo da lista: foca sem pular a tela até ele (quem veio por "Ver OABs" quer a lista).
      el.focus({ preventScroll: el.getBoundingClientRect().top > window.innerHeight });
    };
    focar();
    const raf = requestAnimationFrame(focar);
    const t = setTimeout(focar, 150);
    return () => { cancelAnimationFrame(raf); clearTimeout(t); };
  }, [id]);
  return null;
}

/* ---------------- Captura ---------------- */

// Uma busca por vez na tela: enquanto "Buscar agora" roda, os "Buscar esta" ficam desligados (cada clique gasta 1 das 4 buscas/hora).
const SYNC_EVENT = "advogando:busca-djen";
let buscasAtivas = 0;
function avisarBusca(delta: number) {
  buscasAtivas = Math.max(0, buscasAtivas + delta);
  window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: buscasAtivas }));
}

/** "Buscar agora": uma OAB (oabId) ou todas as ativas do escritório. */
export function SyncNowButton({ oabId, label, small }: { oabId?: string; label: string; small?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [outraBusca, setOutraBusca] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setOutraBusca(((e as CustomEvent<number>).detail ?? 0) > 0);
    setOutraBusca(buscasAtivas > 0); // montou com uma busca já em andamento (ex.: voltou para a aba)
    window.addEventListener(SYNC_EVENT, on);
    return () => window.removeEventListener(SYNC_EVENT, on);
  }, []);
  // Resultado some sozinho depois de alguns segundos.
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), msg.ok ? 8000 : 15000);
    return () => clearTimeout(t);
  }, [msg]);
  const ocupado = pending || outraBusca;
  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" className={small ? "btn-ghost px-3 py-1.5 text-small" : "btn-primary"} disabled={ocupado} aria-busy={pending}
        title={outraBusca && !pending ? "Aguarde a busca em andamento" : undefined}
        onClick={() => {
          if (buscasAtivas > 0) return;
          setMsg(null);
          avisarBusca(1);
          start(async () => {
            try {
              const r = await buscarPublicacoesAgora(oabId);
              if (r.ok) {
                setMsg({ ok: true, text: r.novas === 0 ? "Nenhuma publicação nova." : r.novas === 1 ? "1 publicação nova." : `${r.novas} publicações novas.` });
                router.refresh();
              } else setMsg({ ok: false, text: r.error });
            } catch {
              setMsg({ ok: false, text: "Não foi possível buscar agora. Confira a conexão e tente de novo." });
            } finally {
              avisarBusca(-1);
            }
          });
        }}>
        {pending ? "Buscando…" : label}
      </button>
      {pending && !small && <span className="mt-1 text-small text-muted">Pode levar até um minuto.</span>}
      {msg && <span role={msg.ok ? "status" : "alert"} className={`mt-1 max-w-56 text-right text-small ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
    </span>
  );
}

/* ---------------- Prazos ---------------- */

export function MetaDiasForm({ value }: { value: number }) {
  const [n, setN] = useState(value);
  // valor salvo (o botão Salvar só liga quando há mudança em relação a ele)
  const [base, setBase] = useState(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const valido = Number.isInteger(n) && n >= 0 && n <= 10;
  return (
    <form className="mt-3 space-y-3" onSubmit={(e) => {
      e.preventDefault();
      if (!valido) return;
      setMsg(null);
      start(async () => {
        const r = await updateMetaDias(n);
        if (r.ok) setBase(n);
        setMsg(r.ok
          ? { ok: true, text: r.atualizados ? `Salvo. ${r.atualizados} ${r.atualizados === 1 ? "prazo em aberto foi atualizado" : "prazos em aberto foram atualizados"}.` : "Salvo." }
          : { ok: false, text: r.error });
      });
    }}>
      <label className="label" htmlFor="meta-dias">Meta interna</label>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input id="meta-dias" type="number" min={0} max={10} step={1} required className="input w-20" value={Number.isNaN(n) ? "" : n}
          aria-describedby="meta-dias-hint" aria-invalid={!valido}
          onChange={(e) => setN(e.target.value === "" ? Number.NaN : Number(e.target.value))} />
        <span>dias úteis antes do vencimento</span>
      </div>
      <p id="meta-dias-hint" className="hint">De 0 a 10. Com 0, a meta é o próprio dia do vencimento. Ao salvar, recalculamos a meta dos prazos em aberto.</p>
      {valido && n !== base && (
        <OQueMuda itens={[
          `Meta interna passa de ${metaTexto(base)} para ${metaTexto(n)}.`,
          "Os prazos em aberto ganham a nova meta; os cumpridos não mudam.",
        ]} />
      )}
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending || !valido || n === base}>{pending ? "Salvando…" : "Salvar"}</button>
        {n !== base && !pending && <button type="button" className="btn-link" onClick={() => { setN(base); setMsg(null); }}>Desfazer</button>}
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

const metaTexto = (n: number) => (n === 0 ? "o dia do vencimento" : `${n} ${n === 1 ? "dia útil" : "dias úteis"} antes`);

/** Frase curta "O que muda" antes de salvar um bloco de preferências (mesmo padrão da configuração do Board). */
/**
 * Horário do resumo da manhã do escritório (offices.settings.avisos.resumo_hora, 5h a 11h de Brasília).
 * Vale para quem segue o horário do escritório em Avisos; lido pelo cron /api/cron/lembretes (horaDoResumo).
 */
export function ResumoHoraForm({ value }: { value: number | null }) {
  const [h, setH] = useState<number>(value ?? 7);
  const [base, setBase] = useState<number | null>(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const mudou = h !== base;
  return (
    <form className="mt-3 space-y-3" onSubmit={(e) => {
      e.preventDefault();
      if (!mudou) return;
      setMsg(null);
      start(async () => {
        try {
          const r = await updateOfficeSettingsBlock("avisos", { resumo_hora: h });
          if (r.ok) setBase(h);
          setMsg(r.ok ? { ok: true, text: "Salvo." } : { ok: false, text: r.error });
        } catch {
          setMsg({ ok: false, text: "Não foi possível salvar. Confira a conexão e tente de novo." });
        }
      });
    }}>
      <label className="label" htmlFor="resumo-hora">Horário do resumo da manhã do escritório</label>
      <select id="resumo-hora" className="input w-auto" value={h} aria-describedby="resumo-hora-hint"
        onChange={(e) => setH(Number(e.target.value))}>
        {[5, 6, 7, 8, 9, 10, 11].map((n) => <option key={n} value={n}>{n}h</option>)}
      </select>
      <p id="resumo-hora-hint" className="hint">
        Horário de Brasília. Vale para quem segue o horário do escritório em Avisos; quem escolheu um horário próprio mantém o seu.
        {base == null ? " Sem escolha, o resumo sai às 7h." : ""}
      </p>
      {mudou && <OQueMuda itens={[`O resumo da manhã passa a sair às ${h}h para quem segue o escritório.`]} />}
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending || !mudou}>{pending ? "Salvando…" : "Salvar"}</button>
        {mudou && !pending && <button type="button" className="btn-link" onClick={() => { setH(base ?? 7); setMsg(null); }}>Desfazer</button>}
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

function OQueMuda({ itens }: { itens: string[] }) {
  if (!itens.length) return null;
  return (
    <div className="rounded-[14px] border border-line bg-sunken/70 p-4 text-sm" aria-live="polite">
      <p className="text-overline text-ink-2">O que muda</p>
      <ul className="mt-1 list-disc pl-5 text-ink-2">{itens.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

/* ---------------- Checkout (cartão na Stripe, embutido na página) ---------------- */

type Resultado =
  | { kind: "trialing"; text: string }
  | { kind: "active"; text: string }
  | { kind: "pending" }
  | { kind: "scheduled"; text: string }
  | { kind: "card_updated"; text: string };

/**
 * Formulário do plano: escolha do plano, Mensal/Anual, CPF/CNPJ do titular e o cartão (formulário da Stripe
 * embutido na nossa página; a autenticação do banco abre num modal da própria Stripe, sem sair daqui).
 * Com `trial`, o cartão começa o teste grátis (nada é cobrado hoje; 1ª cobrança no fim do teste).
 * Sem `trial`, assina com a cobrança na hora; com `inicioEm`, só cadastra o cartão e a 1ª cobrança fica para essa data.
 */
export function Checkout({ currentPlan, currentCycle = "monthly", trial = null, initialExtra = 0, ativas = null, inicioEm = null }: {
  currentPlan: PlanCode;
  /** Ciclo da assinatura atual (o seletor começa nele). */
  currentCycle?: BillingCycle;
  /** endsAt: fim do teste já marcado (troca de cartão/plano no teste) ou null (o teste começa agora). */
  trial?: { endsAt: string | null; preauth: boolean } | null;
  /** OABs adicionais contratadas hoje (offices.extra_oabs): o campo começa com elas, para não derrubá-las sem querer. */
  initialExtra?: number;
  /** OABs ativas hoje: avisa e pede confirmação quando o novo plano monitora menos que isso. */
  ativas?: number | null;
  /**
   * ISO de quando a 1ª cobrança acontece, quando a nova assinatura NÃO cobra hoje (reativação dentro do
   * período já pago ou cortesia vigente sem assinatura paga). O servidor decide de novo; isto é só o texto.
   */
  inicioEm?: string | null;
}) {
  const router = useRouter();
  const cartao = useCartaoStripe();
  const [plan, setPlan] = useState<PlanCode>(currentPlan);
  const [cycle, setCycle] = useState<BillingCycle>(currentCycle);
  const extraAtual = allowsExtraOabs(currentPlan) ? Math.max(0, Math.min(90, Math.trunc(initialExtra) || 0)) : 0;
  const [extra, setExtra] = useState(extraAtual);
  const extraOabs = allowsExtraOabs(plan) ? extra : 0;
  const limiteNovo = planOabLimit(plan, extraOabs);
  const excedentes = ativas != null && ativas > limiteNovo ? ativas - limiteNovo : 0;
  const trava = useRef(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [docErr, setDocErr] = useState<string | null>(null);
  const [doc, setDoc] = useState("");
  // Teste recusado (CPF/CNPJ, OAB ou cartão já usados): oferece assinar com cobrança hoje.
  // Com setupIntentId, o cartão já foi salvo e é reaproveitado (não precisa digitar de novo).
  const [semTeste, setSemTeste] = useState<{ msg: string; setupIntentId?: string } | null>(null);
  const [forcarSemTeste, setForcarSemTeste] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const total = planTotalCents(plan, extraOabs, cycle);
  const mensal = planTotalCents(plan, extraOabs, "monthly");
  const anual = planTotalCents(plan, extraOabs, "annual");
  const economia = annualSavingsCents(plan, extraOabs);
  const comTeste = !!trial && !forcarSemTeste;
  const datasTeste = trial ? trialDates(trial.endsAt ?? trialEndsAtFrom()) : null;
  // Sem cobrança hoje (fora do teste): dia da 1ª cobrança, igual ao da mensagem do servidor.
  const diaInicio = !comTeste && inicioEm && Number.isFinite(Date.parse(inicioEm)) ? subscriptionStartDate(inicioEm) : null;
  const extraUnit = cycle === "annual" ? EXTRA_OAB_CENTS * ANNUAL_MONTHS_CHARGED : EXTRA_OAB_CENTS;
  const pronto = cartao.estado === "pronto";
  useEffect(() => { track("InitiateCheckout", { value: total / 100, currency: "BRL" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function enviar(opts: { semTeste?: boolean; setupIntentId?: string } = {}) {
    if (trava.current) return;
    setErr(null);
    // Conferência no navegador (o servidor confere de novo): CPF/CNPJ com dígito verificador.
    const docD = onlyDigits(doc);
    if (!(docD.length === 11 ? isValidCPF(docD) : docD.length === 14 ? isValidCNPJ(docD) : false)) {
      setDocErr("CPF ou CNPJ inválido. Confira os números.");
      document.getElementById("ck-doc")?.focus();
      return;
    }
    setDocErr(null);
    const api = cartao.api.current;
    if (!STRIPE_PK) { setErr(SEM_PAGAMENTO_MSG); return; }
    if (!api || !pronto) { setErr("Aguarde o formulário do cartão carregar."); return; }
    if (excedentes > 0 && !window.confirm(`O plano ${PLANS[plan].name} monitora até ${limiteNovo} ${limiteNovo === 1 ? "OAB" : "OABs"} e hoje há ${ativas} ativas. Quando o plano passar a valer, ${excedentes === 1 ? "a OAB mais recente será pausada" : `as ${excedentes} OABs mais recentes serão pausadas`}. Continuar?`)) return;
    const testeAgora = comTeste && !opts.semTeste;
    const base = { plan, extraOabs, cycle, trial: testeAgora, document: docD };
    trava.current = true;
    setBusy(true);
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
            // O botão principal passa a assinar sem o teste (não reenvia trial=true).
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
      // 4. Começa o teste ou assina com a cobrança na hora.
      const f = await postJson("/api/checkout", { ...base, setupIntentId });
      if (!f.ok) {
        if (f.status === 409 && f.j.code === "trial_used") {
          // O botão principal passa a assinar sem o teste; o aviso oferece reaproveitar o cartão já salvo.
          setForcarSemTeste(true);
          setSemTeste({ msg: String(f.j.error ?? "O teste grátis já foi usado."), setupIntentId });
          return;
        }
        throw new Error(String(f.j.error ?? "Pagamento não processado. Tente de novo."));
      }
      let status = String(f.j.status ?? "");
      // 5. O banco pediu autenticação para a cobrança: modal da Stripe e conferência no servidor.
      if (status === "action") status = await concluirAutenticacao(stripe, String(f.j.clientSecret ?? ""), String(f.j.subscriptionId ?? ""));
      const plano = `${PLANS[plan].name} ${cycleName(cycle)}`;
      if (status === "trialing") {
        const d = trialDates(String(f.j.trialEndsAt ?? trialEndsAtFrom().toISOString()));
        track("StartTrial", { value: 0, currency: "BRL", predicted_ltv: total / 100 });
        setResultado({ kind: "trialing", text: `Teste grátis até ${ddmm(d.lastDay)}. A primeira cobrança, de ${brl(total)} (plano ${plano}), será em ${ddmm(d.chargeDay)}. Cancele antes disso em 1 clique, aqui no Plano.` });
      } else if (status === "scheduled") {
        setResultado({ kind: "scheduled", text: String(f.j.message ?? "Assinatura reativada. A próxima cobrança será no fim do período já pago.") });
      } else if (status === "card_updated") {
        setResultado({ kind: "card_updated", text: String(f.j.message ?? "Cartão atualizado. As próximas cobranças usam o cartão novo.") });
      } else if (status === "active") {
        track("Purchase", { value: total / 100, currency: "BRL", method: "credit_card" });
        setResultado({ kind: "active", text: `Pagamento aprovado: ${brl(total)} no cartão. Plano ${plano} ativo.` });
      } else if (status === "pending") {
        setResultado({ kind: "pending" });
      } else {
        throw new Error("Resposta inesperada do pagamento. Atualize a página para ver a situação do plano.");
      }
      setSemTeste(null);
      router.refresh();
    } catch (e) {
      // Qualquer erro que não seja "teste já usado" (recusa, 3DS não confirmado, falha): o cartão salvo não é
      // reaproveitado na próxima tentativa (a mesma chave devolveria a tentativa já encerrada); digita de novo.
      setSemTeste((s) => (s?.setupIntentId ? { msg: s.msg } : s));
      setErr(e instanceof Error && e.message ? e.message : "Pagamento não processado. Tente de novo.");
    } finally {
      trava.current = false;
      setBusy(false);
    }
  }

  if (resultado) {
    const titulo = resultado.kind === "trialing" ? "Cartão cadastrado. Bom teste!"
      : resultado.kind === "active" ? "Assinatura ativa"
      : resultado.kind === "scheduled" ? "Cartão cadastrado"
      : resultado.kind === "card_updated" ? "Cartão atualizado" : "Pagamento em processamento";
    return (
      <div className="card p-5" role="status">
        <h2 className="text-title-3 text-ink">{titulo}</h2>
        <p className="mt-1 text-body text-ink-2">{resultado.kind === "pending"
          ? "O cartão foi enviado e a confirmação costuma chegar em alguns minutos. Esta página se atualiza com a situação do plano; não é preciso pagar de novo."
          : resultado.text}</p>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void enviar(forcarSemTeste ? { semTeste: true } : {}); }} className="space-y-6" noValidate>
      <fieldset>
        <legend className="mb-3 text-overline text-ink-2">Escolha o plano</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.values(PLANS).map((p) => (
            <label key={p.code} className={`card cursor-pointer p-5 transition-settle focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand ${plan === p.code ? "border-brand shadow-raised ring-4 ring-brand/15" : "hover:-translate-y-0.5 hover:border-line-strong/50 hover:shadow-raised"}`}>
              <input type="radio" name="plan" className="sr-only" checked={plan === p.code} onChange={() => setPlan(p.code)} disabled={busy} />
              <span className="flex items-center justify-between gap-2 font-display text-[1.1875rem] font-semibold leading-[1.625rem] text-ink">{p.name}{p.recommended && <span className="badge border-brand/30 bg-brand-50 font-sans text-brand-700">mais escolhido</span>}</span>
              <span className="mono mt-2 block text-2xl font-semibold tracking-[-0.01em] text-ink">{brl(planTotalCents(p.code, 0, cycle))}<span className="font-sans text-sm font-normal text-muted">{cycleSuffix(cycle)}</span></span>
              <span className="mt-1 block text-sm text-ink-2">{p.oabs} OAB{p.oabs > 1 ? "s" : ""} · {p.tagline}</span>
            </label>
          ))}
        </div>
        {allowsExtraOabs(plan) && (
          <label className="mt-3 flex items-center gap-3 text-sm">OABs adicionais ({brl(extraUnit)}{cycleSuffix(cycle)} cada)
            <input type="number" min={0} max={90} value={extra} disabled={busy} onChange={(e) => setExtra(Math.max(0, Math.min(90, Number(e.target.value) || 0)))} className="input w-24" aria-describedby="ck-extra-hint" />
            <span id="ck-extra-hint" className="text-caption text-muted">Total de adicionais{extraAtual > 0 ? ` (hoje: ${extraAtual})` : ""}</span>
          </label>
        )}
        {excedentes > 0 && (
          <p role="status" className="mt-3 rounded-lg border border-warn/40 bg-warn-50 px-3 py-2 text-sm text-ink">
            Este plano monitora até {limiteNovo} {limiteNovo === 1 ? "OAB" : "OABs"} e hoje há {ativas} ativas. {excedentes === 1 ? "A OAB mais recente será pausada" : `As ${excedentes} OABs mais recentes serão pausadas`} quando o plano passar a valer. Você escolhe quais ficam ativas em Escritório › Captura.
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend className="mb-3 text-overline text-ink-2">Forma de cobrança</legend>
        <div className={SEG} role="radiogroup" aria-label="Mensal ou anual">
          {([["monthly", `Mensal · ${brl(mensal)}/mês`], ["annual", `Anual · ${brl(anual)}/ano`]] as const).map(([k, l]) => (
            <label key={k} className={`${segItem(cycle === k)} cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand`}>
              <input type="radio" name="cycle" className="sr-only" checked={cycle === k} onChange={() => setCycle(k)} disabled={busy} />{l}
            </label>
          ))}
        </div>
        <p className="hint" aria-live="polite">{cycle === "annual"
          ? `${brl(anual)}/ano · ${ANNUAL_FREE_MONTHS} meses grátis (economize ${brl(economia)})`
          : `Cobrado todo mês. No anual: ${brl(anual)}/ano, ${ANNUAL_FREE_MONTHS} meses grátis.`}</p>
      </fieldset>

      <fieldset className="card space-y-4 p-5">
        <legend className="sr-only">Cartão de crédito</legend>
        <p id="ck-cartao-t" className="text-heading text-ink">Cartão de crédito</p>
        <CartaoStripe cartao={cartao} rotuloId="ck-cartao-t" />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium text-ink">CPF ou CNPJ do titular do cartão
            <input id="ck-doc" name="document" required inputMode="numeric" autoComplete="off" maxLength={18} className="input mono mt-1"
              value={doc} disabled={busy} aria-invalid={!!docErr} aria-describedby={docErr ? "ck-doc-erro" : undefined}
              onChange={(e) => {
                const d = onlyDigits(e.target.value).slice(0, 14);
                setDoc(d.length <= 11 ? maskCPF(d) : maskCNPJ(d));
                if (docErr) setDocErr(null);
              }} />
            {docErr && <span id="ck-doc-erro" className="mt-1 block text-small text-danger">{docErr}</span>}
          </label>
        </div>
        <div aria-live="polite">
          {err && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger">{err}</p>}
          {semTeste && (
            <div role="alert" className="space-y-3 rounded-lg border border-warn/40 bg-warn-50 px-3 py-3 text-sm text-ink">
              <p>{semTeste.msg}</p>
              <button type="button" className="btn-primary" disabled={busy || !pronto}
                onClick={() => { setForcarSemTeste(true); void enviar({ semTeste: true, setupIntentId: semTeste.setupIntentId }); }}>
                {busy ? "Processando…" : `Assinar com cobrança hoje: ${brl(total)}`}
              </button>
            </div>
          )}
        </div>
        {comTeste && datasTeste && (
          <p className="rounded-lg bg-sunken px-3 py-2 text-small text-ink-2" aria-live="polite">
            Nada é cobrado hoje. Teste até <span className="text-data">{ddmm(datasTeste.lastDay)}</span>. 1ª cobrança em <span className="text-data">{ddmm(datasTeste.chargeDay)}</span>: <span className="text-data">{brl(total)}</span>{cycle === "annual" ? " (o ano todo)" : ""}, automática no cartão. Para não ser cobrado, cancele antes em 1 clique, aqui no Plano.
            {trial?.preauth ? " Para validar o cartão, fazemos agora uma autorização de R$ 1,00, cancelada na hora (não vira cobrança)." : ""}
          </p>
        )}
        {!comTeste && diaInicio && (
          <p className="text-small text-ink-2" aria-live="polite">Sem cobrança hoje. 1ª cobrança em <span className="text-data">{ddmm(diaInicio)}</span>: <span className="text-data">{brl(total)}</span>{cycle === "annual" ? " (o ano todo), automática no cartão." : ", e depois todo mês, automática no cartão."}</p>
        )}
        {!comTeste && !diaInicio && (
          <p className="text-small text-ink-2" aria-live="polite">Cobrança hoje: <span className="text-data">{brl(total)}</span>{cycle === "annual" ? ", pelos próximos 12 meses." : ", e depois todo mês."}</p>
        )}
        {trial && !semTeste && (
          <p className="text-center text-small">
            {forcarSemTeste
              ? <button type="button" className="underline" disabled={busy} onClick={() => { setErr(null); setForcarSemTeste(false); }}>Voltar ao teste grátis (nada é cobrado hoje)</button>
              : <button type="button" className="underline" disabled={busy} onClick={() => { setErr(null); setForcarSemTeste(true); }}>Assinar agora, sem teste (cobrança hoje)</button>}
          </p>
        )}
        <button className="btn-brand w-full" disabled={busy || !pronto} aria-busy={busy}>
          {busy ? "Processando…" : comTeste ? "Começar 7 dias grátis" : diaInicio ? "Cadastrar cartão" : `Assinar por ${brl(total)}${cycleSuffix(cycle)}`}
        </button>
        <p className="text-center text-small text-muted">Sem fidelidade. Cancele quando quiser. O cartão é guardado pela Stripe, não por nós.</p>
      </fieldset>
    </form>
  );
}

/* ---------------- Controle segmentado (pílulas) ---------------- */

/** Trilho em papel afundado com pílulas; a ativa sobe para o papel do cartão com a sombra leve. 44px de altura. */
const SEG = "inline-flex max-w-full flex-wrap gap-1 rounded-full border border-line bg-sunken p-1";
const segItem = (on: boolean) =>
  `inline-flex min-h-9 items-center justify-center rounded-full px-3.5 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`;

/* ---------------- Abas (?aba=) roláveis, com setas ---------------- */

/** Barra "Áreas do escritório": rola na horizontal; as setas aparecem quando há abas escondidas de um lado. */
export function EscritorioTabs({ tabs, current }: { tabs: [string, string, string][]; current: string }) {
  const ref = useRef<HTMLElement>(null);
  const [lados, setLados] = useState({ esq: false, dir: false });
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const medir = () => setLados({ esq: nav.scrollLeft > 4, dir: nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4 });
    nav.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    medir();
    nav.addEventListener("scroll", medir, { passive: true });
    window.addEventListener("resize", medir);
    return () => { nav.removeEventListener("scroll", medir); window.removeEventListener("resize", medir); };
  }, [current]);
  const rolar = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * Math.max(160, (ref.current?.clientWidth ?? 300) * 0.6), behavior: "smooth" });
  const seta = "absolute inset-y-1 z-10 grid w-8 place-items-center rounded-full bg-sheet text-ink-2 shadow-sheet ring-1 ring-line transition-quick hover:text-ink focus-visible:outline-2 focus-visible:outline-brand";
  return (
    <div className="relative mb-6">
      <nav ref={ref} aria-label="Áreas do escritório" className="relative flex snap-x gap-1 overflow-x-auto scroll-smooth rounded-full border border-line bg-sunken/70 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map(([key, label, href]) => (
          <Link key={key} href={href} scroll={false} aria-current={current === key ? "page" : undefined}
            className={`snap-start whitespace-nowrap rounded-full px-3.5 py-2 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${current === key ? "bg-sheet text-ink shadow-sheet ring-1 ring-line" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
            {label}
          </Link>
        ))}
      </nav>
      {lados.esq && <button type="button" className={`${seta} left-1`} onClick={() => rolar(-1)} aria-label="Ver áreas anteriores" tabIndex={-1}><ChevronLeft size={16} aria-hidden /></button>}
      {lados.dir && <button type="button" className={`${seta} right-1`} onClick={() => rolar(1)} aria-label="Ver mais áreas" tabIndex={-1}><ChevronRight size={16} aria-hidden /></button>}
    </div>
  );
}

/* ---------------- Cabeçalho: corrigir nome e cidade ---------------- */

export function OfficeHeaderEdit({ name, city }: { name: string; city: string }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [n, setN] = useState(name);
  const [c, setC] = useState(city);
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();
  const changed = n.trim() !== name || c.trim() !== city;
  const [aberturas, setAberturas] = useState(0);
  const open = () => { setN(name); setC(city); setErr(null); setAberturas((x) => x + 1); dlg.current?.showModal(); };
  return (
    <>
      <button type="button" className="btn-ghost" onClick={open}><Pencil size={15} aria-hidden /> Corrigir nome e cidade</button>
      <dialog ref={dlg} aria-labelledby="dlg-office-t" className="m-auto w-[min(92vw,440px)] rounded-[14px] border border-line bg-sheet p-0 text-ink shadow-overlay backdrop:bg-scrim backdrop:backdrop-blur-[2px]">
        <form className="space-y-4 p-6" onSubmit={(e) => {
          e.preventDefault();
          setErr(null);
          start(async () => {
            const r = await updateOfficeProfile({ name: n, city: c });
            if (r.ok) { dlg.current?.close(); router.refresh(); } else setErr({ text: r.error, field: r.field });
          });
        }}>
          <div>
            <h2 id="dlg-office-t" className="text-title-3 text-ink">Corrigir nome e cidade</h2>
            <p className="mt-0.5 font-voice text-[1.0625rem] leading-6">O nome aparece no topo desta página, nos convites e nos relatórios.</p>
          </div>
          <div>
            <label className="label" htmlFor="of-nome">Nome do escritório</label>
            <input id="of-nome" className="input" value={n} onChange={(e) => setN(e.target.value)} required minLength={2} maxLength={120}
              aria-invalid={err?.field === "name"} aria-describedby={err?.field === "name" ? "of-err" : undefined} autoFocus />
          </div>
          <div>
            <CidadeUf key={aberturas} id="of-cidade" defaultCidade={separarCidadeUf(city).cidade} defaultUf={separarCidadeUf(city).uf}
              hint="Deixe em branco para não mostrar cidade."
              onChange={(v) => setC(v.confirmado ? `${v.cidade}/${v.uf}` : v.cidade)} />
          </div>
          {err && <p id="of-err" role="alert" className="text-sm text-danger">{err.text}</p>}
          <div className="-mx-6 -mb-6 flex justify-end gap-2 rounded-b-[14px] border-t border-line bg-sunken/50 px-6 py-4">
            <button type="button" className="btn-ghost" onClick={() => dlg.current?.close()}>Cancelar</button>
            <button className="btn-primary" disabled={pending || !changed || n.trim().length < 2}>{pending ? "Salvando…" : "Salvar dados do escritório"}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/* ---------------- Captura: pessoa da OAB ---------------- */

export function OabOwnerSelect({ oabId, value, people, disabled }: { oabId: string; value: string | null; people: { id: string; name: string }[]; disabled?: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(value ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!ok) return;
    const t = setTimeout(() => setOk(false), 4000);
    return () => clearTimeout(t);
  }, [ok]);
  return (
    <span className="inline-flex flex-col" data-dirty-ignore>
      <label className="sr-only" htmlFor={`own-${oabId}`}>Pessoa dona desta OAB</label>
      <select id={`own-${oabId}`} className="input py-1.5 sm:text-small" value={v} disabled={disabled || pending} aria-busy={pending}
        onChange={(e) => {
          const nv = e.target.value, old = v;
          const nome = people.find((p) => p.id === nv)?.name;
          const pergunta = nv
            ? `Passar esta OAB para ${nome ?? "essa pessoa"}? Os próximos prazos sugeridos dela nascem com essa pessoa como responsável.`
            : "Deixar esta OAB sem pessoa definida? Os próximos prazos sugeridos dela nascem sem responsável.";
          if (!window.confirm(pergunta)) { e.target.value = old; return; }
          setV(nv); setErr(null); setOk(false);
          start(async () => {
            try {
              const r = await setOabOwner(oabId, nv || null);
              if (!r.ok) { setV(old); setErr(r.error); } else { setOk(true); router.refresh(); }
            } catch {
              setV(old); setErr("Não foi possível trocar agora. Confira a conexão e tente de novo.");
            }
          });
        }}>
        <option value="">Sem pessoa definida</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {err && <span role="alert" className="mt-1 text-small text-danger">{err}</span>}
      {ok && !err && <span role="status" className="mt-1 text-small text-brand">Pessoa trocada.</span>}
    </span>
  );
}

/* ---------------- IA ---------------- */

export function AiSettingsForm({ value, canEdit }: { value: AiSettings; canEdit: boolean }) {
  const [v, setV] = useState(value);
  // valor salvo: Salvar só liga quando há mudança em relação a ele
  const [base, setBase] = useState(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const changed = v.resumo_publicacao !== base.resumo_publicacao || v.resumo_processo !== base.resumo_processo;
  const efeitos: string[] = [];
  if (v.resumo_publicacao !== base.resumo_publicacao) {
    efeitos.push(v.resumo_publicacao
      ? "Publicações novas voltam a chegar com resumo e prazo sugerido."
      : "Publicações novas chegam sem resumo e sem prazo sugerido; as que já chegaram não mudam.");
  }
  if (v.resumo_processo !== base.resumo_processo) {
    efeitos.push(v.resumo_processo
      ? "A ficha do processo volta a mostrar o resumo do andamento."
      : "A ficha do processo deixa de mostrar o resumo; as publicações continuam lá.");
  }
  efeitos.push("Vale para todo o escritório.");
  const item = (k: keyof AiSettings, titulo: string, desc: string, desligado: string) => (
    <label className="flex items-start gap-3 rounded-[14px] border border-line bg-sheet p-4 shadow-sheet transition-quick hover:border-line-strong/40">
      <input type="checkbox" role="switch" className="mt-0.5 size-4" checked={v[k]} disabled={!canEdit || pending}
        aria-describedby={`ai-${k}-d`} onChange={(e) => setV({ ...v, [k]: e.target.checked })} />
      <span>
        <span className="block text-sm font-semibold">{titulo}</span>
        <span id={`ai-${k}-d`} className="block text-small font-normal text-muted">{v[k] ? desc : desligado}</span>
      </span>
    </label>
  );
  return (
    <form className="mt-4 space-y-3" onSubmit={(e) => {
      e.preventDefault(); setMsg(null);
      start(async () => {
        const r = await updateAiSettings(v);
        if (r.ok) setBase(v);
        setMsg(r.ok ? { ok: true, text: "Salvo." } : { ok: false, text: r.error });
      });
    }}>
      {item("resumo_publicacao", "Resumo da publicação e prazo sugerido", "A IA resume cada publicação nova e sugere o prazo. A data é sempre calculada pelas regras, não pela IA.", "Desligado: publicações novas chegam sem resumo nem prazo sugerido.")}
      {item("resumo_processo", "Resumo do processo", "A IA resume o andamento do processo a partir das publicações.", "Desligado: a ficha do processo mostra só as publicações.")}
      {canEdit && changed && <OQueMuda itens={efeitos} />}
      {canEdit ? (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={pending || !changed}>{pending ? "Salvando…" : "Salvar"}</button>
          {changed && !pending && <button type="button" className="btn-link" onClick={() => { setV(base); setMsg(null); }}>Desfazer</button>}
          {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
        </div>
      ) : <p className="text-sm text-muted">Sua função não altera a IA.</p>}
    </form>
  );
}

/* ---------------- Preferências pessoais ---------------- */

/** Densidade (mesma chave e classe do menu da conta) e atalhos de uma letra. */
export function PersonalPrefsForm({ value }: { value: ProfilePrefs }) {
  const router = useRouter();
  const [v, setV] = useState(value);
  // o que está valendo agora (a densidade deste aparelho fica no navegador): Salvar só liga com mudança
  const [base, setBase] = useState(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    try {
      const d = localStorage.getItem("adv-density");
      if (d === "compacta" || d === "conforto") { setV((o) => ({ ...o, densidade: d })); setBase((o) => ({ ...o, densidade: d })); }
    } catch { /* ok */ }
  }, []);
  const changed = v.densidade !== base.densidade || v.atalhos !== base.atalhos;
  const efeitos: string[] = [];
  if (v.densidade !== base.densidade) efeitos.push(v.densidade === "compacta" ? "As listas ficam mais juntas: cabem mais itens por tela." : "As listas voltam ao espaçamento confortável.");
  if (v.atalhos !== base.atalhos) efeitos.push(v.atalhos ? "Atalhos de uma letra passam a funcionar (N, G e uma letra, ?)." : "Atalhos de uma letra deixam de funcionar; Ctrl K continua.");
  if (efeitos.length) efeitos.push("Vale só para você.");
  return (
    <form className="mt-3 space-y-4" onSubmit={(e) => {
      e.preventDefault(); setMsg(null);
      try { localStorage.setItem("adv-density", v.densidade); } catch { /* ok */ }
      document.documentElement.classList.toggle("dense", v.densidade === "compacta");
      // uma única gravação (densidade e atalhos juntos) para uma não sobrescrever a outra em profiles.prefs
      start(async () => {
        const r = await updateProfilePrefs({ densidade: v.densidade, atalhos: v.atalhos });
        if (r.ok) { setBase(v); setMsg({ ok: true, text: "Salvo." }); router.refresh(); } else setMsg({ ok: false, text: r.error });
      });
    }}>
      <fieldset>
        <legend className="label">Densidade das listas</legend>
        <div className={SEG}>
          {([["conforto", "Confortável"], ["compacta", "Compacta"]] as const).map(([k, l]) => (
            <label key={k} className={`${segItem(v.densidade === k)} cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand`}>
              <input type="radio" name="densidade" className="sr-only" checked={v.densidade === k} onChange={() => setV({ ...v, densidade: k })} />{l}
            </label>
          ))}
        </div>
        <p className="hint">Compacta mostra mais itens por tela. Também fica no menu da conta.</p>
      </fieldset>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" role="switch" className="mt-0.5 size-4" checked={v.atalhos} onChange={(e) => setV({ ...v, atalhos: e.target.checked })} aria-describedby="pf-at-h" />
        <span><span className="font-semibold">Atalhos de uma letra</span>
          <span id="pf-at-h" className="block text-small font-normal text-muted">Ex.: N abre o Novo; G e uma letra trocam de tela. Desligue se usa leitor de tela com atalhos próprios.</span></span>
      </label>
      {changed && <OQueMuda itens={efeitos} />}
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={pending || !changed}>{pending ? "Salvando…" : "Salvar"}</button>
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

export function ThemePicker() {
  const [t, setT] = useState<string>("auto");
  useEffect(() => { try { setT(localStorage.getItem("adv-theme") ?? "auto"); } catch { /* ok */ } }, []);
  const apply = (v: string) => {
    setT(v);
    try { if (v === "auto") localStorage.removeItem("adv-theme"); else localStorage.setItem("adv-theme", v); } catch { /* ok */ }
    const dark = v === "dark" || (v === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  };
  return (
    <div className={`mt-3 ${SEG}`} role="group" aria-label="Tema">
      {[["auto", "Automático"], ["light", "Claro"], ["dark", "Escuro"]].map(([k, l]) => <button key={k} type="button" aria-pressed={t === k} onClick={() => apply(k)} className={segItem(t === k)}>{l}</button>)}
    </div>
  );
}

export function PushToggle({ vapidKey }: { vapidKey: string }) {
  const [state, setState] = useState<"idle" | "on" | "denied" | "unsupported" | "busy">("idle");
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) { setState("unsupported"); return; }
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => s && setState("on")).catch(() => {});
  }, []);
  if (!vapidKey || state === "unsupported") return <p className="mt-3 text-sm text-muted">Avisos não disponíveis neste navegador. No iPhone, instale o app na tela inicial primeiro.</p>;
  return (
    <button type="button" className="btn-ghost mt-3" disabled={state === "on" || state === "busy"} onClick={async () => {
      setState("busy");
      try {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") { setState("denied"); return; }
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(vapidKey) });
        const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
        const r = await savePushSubscription({ endpoint: j.endpoint, keys: j.keys });
        setState(r.ok ? "on" : "idle");
      } catch { setState("idle"); }
    }}>
      {state === "on" ? "Avisos ativados neste aparelho" : state === "denied" ? "Permissão negada no navegador" : "Ativar avisos neste aparelho"}
    </button>
  );
}

function urlB64(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
