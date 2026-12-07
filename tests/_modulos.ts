/**
 * Apoio dos testes (não é teste: o glob é tests/*.test.ts e este arquivo começa com "_").
 *
 * Os módulos do app importam "server-only", "next/*" e "@/..." (alias do tsconfig), que o Node sozinho não
 * resolve. `apelidos()` registra um hook de resolução que:
 *  - troca "server-only" por um módulo vazio;
 *  - resolve "@/x" para src/x.ts (o arquivo de verdade);
 *  - troca os especificadores dados em `trocas` por módulos falsos (código-fonte JS).
 * Chame ANTES do `await import(...)` dos módulos testados.
 *
 * `falso(nomes)` gera o código de um módulo cujas funções exportadas delegam para globalThis.__falsos[nome]
 * (o teste troca a implementação quando quiser; sem implementação, a função devolve undefined).
 */
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SRC = path.join(process.cwd(), "src");
const VAZIO = "data:text/javascript,export {};";
const dataUrl = (codigo: string) => `data:text/javascript,${encodeURIComponent(codigo)}`;

export function apelidos(trocas: Record<string, string> = {}) {
  registerHooks({
    resolve(spec, ctx, next) {
      if (Object.prototype.hasOwnProperty.call(trocas, spec)) return { url: dataUrl(trocas[spec]), shortCircuit: true };
      if (spec === "server-only") return { url: VAZIO, shortCircuit: true };
      if (spec.startsWith("@/")) {
        const base = path.join(SRC, spec.slice(2));
        const arq = [`${base}.ts`, path.join(base, "index.ts")].find((f) => existsSync(f));
        if (arq) return { url: pathToFileURL(arq).href, shortCircuit: true };
      }
      return next(spec, ctx);
    },
  });
}

/** Código de um módulo falso: cada nome vira uma função que chama globalThis.__falsos[nome]. */
export function falso(nomes: string[], extra = "") {
  const linhas = nomes.map((n) => `export const ${n} = (...a) => { const f = (globalThis.__falsos ??= {})[${JSON.stringify(n)}]; return f ? f(...a) : undefined; };`);
  return `${linhas.join("\n")}\n${extra}`;
}

/** Troca a implementação de funções dos módulos falsos. */
export function definirFalsos(fns: Record<string, (...a: never[]) => unknown>) {
  const g = globalThis as unknown as { __falsos?: Record<string, unknown> };
  g.__falsos = { ...(g.__falsos ?? {}), ...fns };
}

/**
 * Módulo falso de "@/lib/stripe" (o de verdade usa parameter properties, que o strip-types do Node não aceita,
 * e chama a API). Os objetos ficam em globalThis.__stripe (invoices, subs, charges, disputes, pis) e cada chamada
 * que altera algo vai para globalThis.__stripe.chamadas. `falhar[nome] = mensagem` faz a função lançar.
 * Os leitores tolerantes a versão (invoiceSubscriptionId etc.) seguem a mesma regra do arquivo real.
 */
export const STRIPE_FALSO = `
import { oabsExtrasNosItens } from "@/lib/plans";
export class StripeError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const st = () => (globalThis.__stripe ??= { invoices: {}, subs: {}, charges: {}, disputes: {}, pis: {}, chamadas: [], falhar: {} });
const falha = (nome) => { const m = st().falhar?.[nome]; if (m) throw new StripeError(500, m); };
const pega = async (tipo, id) => { const o = st()[tipo][id]; if (!o) throw new StripeError(404, "não existe: " + id); return structuredClone(o); };
export const getInvoice = (id) => pega("invoices", id);
export const getSubscription = (id) => pega("subs", id);
export const getCharge = (id) => pega("charges", id);
export const getDispute = (id) => pega("disputes", id);
export const getPaymentIntent = (id) => pega("pis", id);
export const cancelSubscription = async (id) => { falha("cancelSubscription"); st().chamadas.push(["cancel", id]); const s = st().subs[id]; if (s) s.status = "canceled"; return s ?? null; };
export const refundPaymentIntent = async (pi, motivo) => { falha("refundPaymentIntent"); st().chamadas.push(["refund", pi, motivo]); return { id: "re_falso", status: "succeeded" }; };
export const postponeSubscriptionBilling = async (id, d) => { falha("postponeSubscriptionBilling"); st().chamadas.push(["postpone", id, new Date(d).toISOString()]); return st().subs[id] ?? { id }; };
export const setSubscriptionMetadata = async (id, m) => { st().chamadas.push(["metadata", id, m]); const s = st().subs[id]; if (s) s.metadata = { ...(s.metadata ?? {}), ...m }; return s; };
const fromUnix = (s) => (typeof s === "number" && s > 0 ? new Date(s * 1000).toISOString() : null);
export const invoiceSubscriptionId = (inv) => inv.parent?.subscription_details?.subscription ?? inv.subscription ?? inv.lines?.data?.find((l) => l.subscription)?.subscription ?? null;
export const invoicePaymentIntentId = (inv) => { const p = inv.payments?.data?.find((x) => x.status === "paid") ?? inv.payments?.data?.[0]; return p?.payment?.payment_intent ?? inv.payment_intent ?? null; };
export const invoicePeriodEnd = (inv) => { const e = (inv.lines?.data ?? []).map((l) => l.period?.end ?? 0).filter((n) => n > 0); return fromUnix(e.length ? Math.max(...e) : null); };
export const invoicePaidAt = (inv) => fromUnix(inv.status_transitions?.paid_at ?? null) ?? new Date().toISOString();
export const oabsExtrasDaAssinatura = (s) => oabsExtrasNosItens(s.items?.data);
export const verifyWebhookSignature = (...a) => (globalThis.__falsos?.verifyWebhookSignature ?? (() => true))(...a);
`;
