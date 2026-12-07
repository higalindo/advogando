"use client";
/**
 * Cartão de crédito pela Stripe, EMBUTIDO na nossa página (Payment Element dentro de um iframe da Stripe):
 * o número do cartão vai do navegador direto para a Stripe; o nosso servidor só recebe ids.
 * Stripe.js é carregado sem pacote npm (um <script> criado por código, uma vez só, com Promise em cache);
 * a CSP com nonce + strict-dynamic permite script inserido por código.
 * Também tem a troca do mensal para o anual (Escritório › Plano), que pode pedir a autenticação do banco (3DS).
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { brl } from "@/lib/plans";
import { migrarParaAnualAction } from "@/app/app/_actions/assinatura";
import { confirmar } from "@/components/app/confirmar";

/* ---------------- Tipos mínimos do Stripe.js (sem pacote npm) ---------------- */

type StripeErro = { message?: string; type?: string; code?: string };
type Aparencia = { theme?: "stripe" | "night" | "flat"; variables?: Record<string, string>; rules?: Record<string, Record<string, string>> };
export type StripePaymentElement = {
  mount: (el: HTMLElement) => void;
  destroy: () => void;
  on: (evento: string, cb: (e: { complete?: boolean; error?: StripeErro }) => void) => void;
};
export type StripeElements = {
  create: (tipo: "payment", opcoes?: Record<string, unknown>) => StripePaymentElement;
  submit: () => Promise<{ error?: StripeErro }>;
  update: (opcoes: { appearance?: Aparencia }) => void;
};
export type StripeJs = {
  elements: (opcoes: Record<string, unknown>) => StripeElements;
  confirmSetup: (opcoes: {
    elements: StripeElements; clientSecret: string; confirmParams: { return_url: string }; redirect: "if_required";
  }) => Promise<{ error?: StripeErro; setupIntent?: { id: string; status: string } }>;
  handleNextAction: (opcoes: { clientSecret: string }) => Promise<{ error?: StripeErro; paymentIntent?: { id: string; status: string } }>;
};
type StripeCtor = (chave: string, opcoes?: Record<string, unknown>) => StripeJs;

declare global {
  interface Window { Stripe?: StripeCtor }
}

/** Chave pública da Stripe (vai para o navegador). Sem ela, o pagamento fica desligado com um aviso. */
export const STRIPE_PK = (process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "").trim();
export const SEM_PAGAMENTO_MSG = "Pagamento ainda não configurado. Fale com o suporte.";
const FALHA_CARREGAR = "Não foi possível carregar o formulário do cartão. Confira a conexão e recarregue a página.";

/* ---------------- Carregar o Stripe.js uma vez ---------------- */

let scriptPromise: Promise<StripeCtor> | null = null;
let stripePromise: Promise<StripeJs | null> | null = null;

function carregarScript(): Promise<StripeCtor> {
  if (window.Stripe) return Promise.resolve(window.Stripe);
  scriptPromise ??= new Promise<StripeCtor>((resolve, reject) => {
    const existente = document.querySelector<HTMLScriptElement>('script[src^="https://js.stripe.com/v3"]');
    const s = existente ?? document.createElement("script");
    const falhou = () => { scriptPromise = null; reject(new Error(FALHA_CARREGAR)); };
    s.addEventListener("load", () => (window.Stripe ? resolve(window.Stripe) : falhou()), { once: true });
    s.addEventListener("error", () => { s.remove(); falhou(); }, { once: true });
    if (!existente) {
      s.src = "https://js.stripe.com/v3/";
      s.async = true;
      document.head.appendChild(s);
    }
  });
  return scriptPromise;
}

/** Instância do Stripe.js (null sem a chave pública). Rejeita se o script não carregar. */
export function carregarStripe(): Promise<StripeJs | null> {
  if (typeof window === "undefined" || !STRIPE_PK) return Promise.resolve(null);
  stripePromise ??= carregarScript().then((Stripe) => Stripe(STRIPE_PK, { locale: "pt-BR" })).catch((e) => {
    stripePromise = null;
    throw e;
  });
  return stripePromise;
}

/* ---------------- Aparência com as cores do tema (claro/escuro) ---------------- */

function aparencia(): Aparencia {
  const css = getComputedStyle(document.documentElement);
  const cor = (v: string) => {
    const x = css.getPropertyValue(v).trim();
    return /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))$/i.test(x) ? x : undefined;
  };
  const escuro = document.documentElement.classList.contains("dark");
  const variables: Record<string, string> = { borderRadius: "8px", spacingUnit: "4px", fontSizeBase: "15px" };
  const mapa: [string, string][] = [
    ["colorPrimary", "--color-brand"], ["colorBackground", "--color-sheet"], ["colorText", "--color-ink"],
    ["colorTextSecondary", "--color-ink-2"], ["colorTextPlaceholder", "--color-muted"], ["colorDanger", "--color-danger"],
  ];
  for (const [k, v] of mapa) { const c = cor(v); if (c) variables[k] = c; }
  // Fonte: a do corpo da página (o iframe não tem a Inter carregada; cai na fonte do sistema).
  const fonte = getComputedStyle(document.body).fontFamily;
  if (fonte) variables.fontFamily = fonte;
  const borda = cor("--color-line-strong");
  const foco = cor("--color-brand");
  return {
    theme: escuro ? "night" : "stripe",
    variables,
    rules: {
      ".Input": { boxShadow: "none", ...(borda ? { border: `1px solid ${borda}` } : {}) },
      ".Input:focus": { boxShadow: foco ? `0 0 0 3px ${foco}33` : "none", ...(foco ? { borderColor: foco } : {}) },
      ".Label": { fontWeight: "500" },
    },
  };
}

/* ---------------- Formulário do cartão ---------------- */

export type EstadoCartao = "sem-chave" | "carregando" | "pronto" | "erro";

/**
 * Monta o Payment Element (só cartão, sem carteiras digitais) no div de `ref`.
 * `api.current` guarda { stripe, elements } quando o formulário está pronto.
 */
export function useCartaoStripe() {
  const ref = useRef<HTMLDivElement>(null);
  const api = useRef<{ stripe: StripeJs; elements: StripeElements } | null>(null);
  const [estado, setEstado] = useState<EstadoCartao>(STRIPE_PK ? "carregando" : "sem-chave");
  useEffect(() => {
    if (!STRIPE_PK) return;
    let vivo = true;
    let el: StripePaymentElement | null = null;
    let obs: MutationObserver | null = null;
    setEstado("carregando");
    carregarStripe().then((stripe) => {
      if (!vivo || !stripe || !ref.current) return;
      const elements = stripe.elements({
        mode: "setup", currency: "brl", allowedPaymentMethodTypes: ["card"], locale: "pt-BR", appearance: aparencia(),
      });
      el = elements.create("payment", { wallets: { applePay: "never", googlePay: "never" } });
      el.on("ready", () => { if (vivo) setEstado("pronto"); });
      el.on("loaderror", () => { if (vivo) setEstado("erro"); });
      el.mount(ref.current);
      api.current = { stripe, elements };
      // Troca de tema (claro/escuro) com a página aberta: o cartão acompanha.
      obs = new MutationObserver(() => elements.update({ appearance: aparencia() }));
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    }).catch(() => { if (vivo) setEstado("erro"); });
    return () => {
      vivo = false;
      obs?.disconnect();
      try { el?.destroy(); } catch { /* já destruído */ }
      api.current = null;
    };
  }, []);
  return { ref, api, estado };
}

/** Área do cartão: o iframe da Stripe e os avisos de carregamento/configuração. */
export function CartaoStripe({ cartao, rotuloId }: { cartao: ReturnType<typeof useCartaoStripe>; rotuloId?: string }) {
  const { ref, estado } = cartao;
  if (estado === "sem-chave") {
    return <p role="alert" className="rounded-lg border border-warn/40 bg-warn-50 px-3 py-2 text-sm text-ink">{SEM_PAGAMENTO_MSG}</p>;
  }
  return (
    <div>
      <div ref={ref} aria-labelledby={rotuloId} aria-busy={estado === "carregando"} className="min-h-[120px]" />
      {estado === "carregando" && <p className="text-small text-muted" aria-live="polite">Carregando o formulário do cartão…</p>}
      {estado === "erro" && <p role="alert" className="text-small text-danger">{FALHA_CARREGAR}</p>}
    </div>
  );
}

/* ---------------- Autenticação do banco (3DS) e confirmação ---------------- */

/** POST JSON para as nossas rotas; devolve status e corpo (corpo vazio se não for JSON). */
export async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; j: Record<string, unknown> }> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, j };
}

const texto = (v: unknown, padrao: string) => (typeof v === "string" && v.trim() ? v : padrao);

/**
 * O banco pediu autenticação: abre o modal da própria Stripe sobre a nossa página e, depois,
 * confere a cobrança em /api/checkout/confirmar. Lança Error com a mensagem para o usuário.
 */
export async function concluirAutenticacao(stripe: StripeJs, clientSecret: string, subscriptionId: string): Promise<"active" | "pending"> {
  const RECUSA = "O banco não confirmou o pagamento. Nada foi cobrado. Tente de novo ou use outro cartão.";
  let erro3ds: string | null = null;
  try {
    const { error } = await stripe.handleNextAction({ clientSecret });
    if (error) erro3ds = texto(error.message, RECUSA);
  } catch (e) {
    erro3ds = e instanceof Error && e.message ? e.message : RECUSA;
  }
  // Mesmo com a autenticação recusada ou fechada, o servidor confere: recusada, ele encerra a tentativa
  // (sem deixar um pagamento "em processamento" preso, que bloquearia uma nova tentativa).
  let c: Awaited<ReturnType<typeof postJson>>;
  try { c = await postJson("/api/checkout/confirmar", { subscriptionId }); }
  catch { throw new Error(erro3ds ?? "Sem conexão para confirmar o pagamento. Atualize a página para ver a situação do plano."); }
  if (c.ok && c.j.status === "active") return "active";
  if (c.ok && c.j.status === "pending") return "pending";
  if (erro3ds) throw new Error(erro3ds);
  if (!c.ok) throw new Error(texto(c.j.error, RECUSA));
  throw new Error("O banco ainda pede a confirmação do pagamento. Tente de novo em instantes.");
}

/* ---------------- Trocar do mensal para o anual ---------------- */

/**
 * Cartão "Trocar para o anual" (Escritório › Plano): cobra agora o ano no cartão salvo.
 * O ano começa a contar no fim do mês já pago. Se o banco pedir autenticação, abre o modal da Stripe.
 */
export function TrocarParaAnual({ valorAnoCents, economiaCents, final }: { valorAnoCents: number; economiaCents: number; final: string | null }) {
  const router = useRouter();
  const trava = useRef(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cartao = final ? `no cartão final ${final}` : "no cartão salvo";

  async function trocar() {
    if (trava.current) return;
    if (!(await confirmar(`Trocar para o plano anual e cobrar agora ${brl(valorAnoCents)} ${cartao}? O ano começa a contar no fim do mês já pago.`))) return;
    // Clique duplo: as duas chamadas recebem a mesma resposta do diálogo; a trava impede cobrar duas vezes.
    if (trava.current) return;
    trava.current = true;
    setBusy(true);
    setMsg(null);
    try {
      const r = await migrarParaAnualAction();
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      if (r.action) {
        const stripe = await carregarStripe();
        if (!stripe) { setMsg({ ok: false, text: SEM_PAGAMENTO_MSG }); return; }
        const st = await concluirAutenticacao(stripe, r.action.clientSecret, r.action.subscriptionId);
        setMsg({ ok: true, text: st === "active"
          ? `Pronto: plano anual ativo. Cobramos ${brl(valorAnoCents)} ${cartao}.`
          : "Pagamento em processamento. O plano anual passa a valer assim que ele for confirmado." });
      } else {
        setMsg({ ok: true, text: r.message ?? "Pronto: plano anual ativo." });
      }
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error && e.message ? e.message : "Não foi possível trocar para o anual agora. Tente de novo em alguns minutos." });
    } finally {
      trava.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="anual-t" className="card p-5">
      <h2 id="anual-t" className="text-heading text-ink">Trocar para o anual</h2>
      <p className="mt-1 text-body text-ink-2">
        <span className="text-data text-ink">{brl(valorAnoCents)}/ano</span> · 2 meses grátis (economize <span className="text-data">{brl(economiaCents)}</span> por ano).
      </p>
      <p className="mt-1 text-small text-muted">O ano começa a contar no fim do mês já pago; cobramos agora {cartao}.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" onClick={trocar} disabled={busy || msg?.ok === true} aria-busy={busy}>
          {busy ? "Processando…" : `Trocar para o anual por ${brl(valorAnoCents)}`}
        </button>
      </div>
      <div aria-live="polite">
        {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-3 text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p>}
      </div>
    </section>
  );
}
