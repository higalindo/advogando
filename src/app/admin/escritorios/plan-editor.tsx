"use client";
import { useState, useTransition } from "react";
import { setOfficePlan } from "../actions";
import { confirmar } from "@/components/app/confirmar";
import { PLANS, normalizePlan, type PlanCode } from "@/lib/plans";

type Plano = PlanCode;
type Situacao = "trialing" | "active" | "past_due" | "expired" | "canceled";

const PLANOS: [Plano, string][] = Object.values(PLANS).map((p) => [p.code, p.name]);
const SITUACOES: [Situacao, string][] = [["trialing", "Em teste"], ["active", "Ativo"], ["past_due", "Inadimplente"], ["expired", "Expirado"], ["canceled", "Cancelado"]];
const rotulo = (lista: [string, string][], v: string) => lista.find(([k]) => k === v)?.[1] ?? v;

/**
 * Ajuste manual de plano/situação (correção). Não mexe na Stripe: a cobrança continua lá,
 * e a confirmação diz isso. `cobranca`: tem assinatura viva na Stripe (null = não deu para saber).
 * Para mês ou ano grátis, use "Dar 1 mês grátis" / "Dar 1 ano grátis" (darCortesia), que adia a cobrança na Stripe.
 */
export function PlanEditor({ id, plan: planRaw, status, cobranca = null }: { id: string; plan: string; status: string; cobranca?: boolean | null }) {
  const plan = normalizePlan(planRaw); // linha ainda não migrada pode trazer mesa/sala/andar/sede
  const [p, setP] = useState<string>(plan);
  // Situação desconhecida fica como está (opção extra), nunca cai em "Em teste" sozinha.
  const [s, setS] = useState(status);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [pending, start] = useTransition();
  // Depois de salvar, o revalidatePath traz plano/situação novos nas props. A key é o id do escritório
  // (não remonta), então os selects acompanham aqui e a mensagem "Salvo." continua na tela.
  const [base, setBase] = useState<{ plan: string; status: string }>({ plan, status });
  if (base.plan !== plan || base.status !== status) {
    setBase({ plan, status });
    setP(plan);
    setS(status);
  }
  const conhecida = SITUACOES.some(([k]) => k === status);
  return (
    <details className="text-caption">
      <summary className="cursor-pointer rounded-sm font-medium text-ink-2 underline-offset-4 hover:underline">ajustar</summary>
      <div className="mt-1 space-y-1">
        <select aria-label="Plano" className="input py-1 text-caption" value={p} onChange={(e) => setP(e.target.value)}>
          {PLANOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="Situação" className="input py-1 text-caption" value={s} onChange={(e) => setS(e.target.value)}>
          {!conhecida && <option value={status}>{status}</option>}
          {SITUACOES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button type="button" className="btn-ghost w-full px-2 py-1 text-caption" disabled={pending} onClick={async () => {
          if (p === plan && s === status) { setMsg({ ok: true, t: "Nada mudou." }); return; }
          if (!SITUACOES.some(([k]) => k === s)) { setMsg({ ok: false, t: "Escolha uma situação válida." }); return; }
          const corta = s === "canceled" || s === "expired";
          const aviso = cobranca === false
            ? "Isto só muda o Advogando; nada é alterado na Stripe."
            : `Isto NÃO altera a assinatura na Stripe${cobranca === null ? " (se houver)" : ""}: a cobrança continua no valor atual${corta ? ", mesmo com o acesso cortado" : ""}, e o próximo pagamento confirmado volta o escritório para Ativo no plano da assinatura.`;
          if (!(await confirmar({ titulo: `Alterar para ${rotulo(PLANOS, p)} / ${rotulo(SITUACOES, s)}?`, texto: aviso, ok: "Alterar" }))) return;
          setMsg(null);
          start(async () => {
            try { const r = await setOfficePlan(id, p as Plano, s as Situacao); setMsg(r.ok ? { ok: true, t: "Salvo." } : { ok: false, t: r.error }); }
            catch { setMsg({ ok: false, t: "Não foi possível salvar. Tente de novo." }); }
          });
        }}>{pending ? "Salvando…" : "Salvar"}</button>
        {/* Região viva sempre presente: o leitor de tela anuncia o "Salvo." que entra nela. */}
        <p role="status" className={msg?.ok === false ? "text-danger" : "text-brand-700"}>{msg?.t ?? ""}</p>
      </div>
    </details>
  );
}
