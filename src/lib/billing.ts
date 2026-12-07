import { numeroOab } from "@/lib/oab-formato";
import "server-only";
import type { createAdminClient } from "@/lib/supabase/server";
import { planName, planOabLimit } from "@/lib/plans";
import { sendPush } from "@/lib/push";

/**
 * Regras de cobrança que mexem no banco e são usadas pelo webhook, pelo cron e pelo checkout
 * (sempre com o cliente da service role).
 */
type SB = ReturnType<typeof createAdminClient>;

async function donosDoEscritorio(sb: SB, officeId: string): Promise<string[]> {
  const { data } = await sb.from("office_members").select("user_id").eq("office_id", officeId).in("role", ["owner", "admin"]);
  return ((data ?? []) as { user_id: string }[]).map((o) => o.user_id);
}

async function avisar(sb: SB, officeId: string, title: string, body: string, link: string) {
  try {
    const ids = await donosDoEscritorio(sb, officeId);
    if (!ids.length) return;
    const { error } = await sb.from("notifications").insert(ids.map((user_id) => ({ user_id, office_id: officeId, title, body, link })));
    if (error) console.error("billing: notificação", officeId, error.message);
    await sendPush(ids, { title, body, url: link }).catch((e) => console.error("billing: push", (e as Error).message));
  } catch (e) {
    console.error("billing: aviso", officeId, (e as Error).message);
  }
}

/**
 * Downgrade (ou queda de OABs adicionais): deixa ativas só as OABs que cabem no plano.
 * Determinístico: ficam as mais antigas (created_at, depois id); as mais novas são pausadas (active=false),
 * sem apagar nada: a pessoa escolhe quais reativar em Escritório › Captura, dentro do limite.
 * Idempotente. Nunca lança (o plano já foi gravado; uma falha aqui fica no log e o sync também respeita o limite).
 * Devolve os ids pausados.
 */
export async function enforceOabLimit(sb: SB, officeId: string, plan: string, extraOabs = 0): Promise<string[]> {
  try {
    const limite = planOabLimit(plan, extraOabs);
    const { data, error } = await sb.from("oabs").select("id, uf, number, created_at")
      .eq("office_id", officeId).eq("active", true)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(1000);
    if (error) { console.error("billing: OABs do escritório", officeId, error.message); return []; }
    const ativas = (data ?? []) as { id: string; uf: string; number: string }[];
    if (ativas.length <= limite) return [];
    const excedentes = ativas.slice(limite);
    const ids = excedentes.map((o) => o.id);
    const { error: upErr } = await sb.from("oabs").update({ active: false }).eq("office_id", officeId).in("id", ids);
    if (upErr) { console.error("billing: pausar OABs excedentes", officeId, upErr.message); return []; }
    const lista = excedentes.map((o) => `${o.uf} ${numeroOab(o.number)}`).join(", ");
    await sb.from("activity_log").insert({
      office_id: officeId, user_id: null, action: "plan.oabs_paused", entity: "office", entity_id: officeId,
      meta: { plan, extra_oabs: extraOabs, limite, pausadas: ids },
    }).then(({ error: e }) => { if (e) console.error("billing: registro das OABs pausadas", e.message); });
    const n = ids.length;
    await avisar(sb, officeId,
      n === 1 ? "1 OAB pausada pelo limite do plano" : `${n} OABs pausadas pelo limite do plano`,
      `O plano ${planName(plan)} monitora até ${limite} ${limite === 1 ? "OAB" : "OABs"}. Pausamos as mais recentes (${lista}). Troque quais ficam ativas em Escritório › Captura.`,
      "/app/escritorio?parte=captura");
    return ids;
  } catch (e) {
    console.error("billing: enforceOabLimit", officeId, (e as Error).message);
    return [];
  }
}

export type BillingIssueKind = "valor_divergente" | "pago_apos_cancelamento" | "assinatura_desconhecida" | "cobranca_sem_registro" | "bonus_anual_pendente"
  /** Assinatura que devia ter sido cancelada na Stripe e não foi (a Stripe não confirmou): cancelar no painel. */
  | "cancelamento_pendente"
  /** Inclusão de OABs adicionais paga que não ficou na assinatura (mudança pendente vencida): estornar ou aplicar. */
  | "oabs_pagas_sem_aplicar";
/** Pendências que não são "pagamento recebido": o escritório não recebe o aviso "Recebemos seu pagamento". */
const SEM_AVISO_DE_PAGAMENTO: readonly BillingIssueKind[] = ["cancelamento_pendente"];

/**
 * Pagamento confirmado que não ativou nada (valor divergente, pago depois do cancelamento): fica registrado
 * para o admin da plataforma revisar (billing_issues; sem a tabela, no activity_log) e o escritório é avisado
 * de que o pagamento chegou e está em conferência. Idempotente por (kind, ref). Nunca lança.
 */
export async function recordBillingIssue(sb: SB, i: {
  kind: BillingIssueKind; ref: string; officeId: string | null; subscriptionId?: string | null; paymentId?: string | null;
  amountCents?: number | null; expectedCents?: number | null; detail?: string;
}) {
  try {
    const row = {
      office_id: i.officeId, subscription_id: i.subscriptionId ?? null, payment_id: i.paymentId ?? null, kind: i.kind, ref: i.ref,
      amount_cents: i.amountCents ?? null, expected_cents: i.expectedCents ?? null, detail: i.detail?.slice(0, 500) ?? null,
    };
    const { data, error } = await sb.from("billing_issues").upsert(row, { onConflict: "kind,ref", ignoreDuplicates: true }).select("id");
    let novo = !!data?.length;
    if (error) {
      // Migração 20261211000200_1 pendente: registra no activity_log (o /admin já lê esse registro).
      console.error("billing: billing_issues indisponível", error.code, error.message);
      const { count } = await sb.from("activity_log").select("id", { count: "exact", head: true })
        .eq("action", `billing.issue.${i.kind}`).eq("entity_id", i.ref);
      novo = !count;
      if (novo) {
        await sb.from("activity_log").insert({
          office_id: i.officeId, user_id: null, action: `billing.issue.${i.kind}`, entity: "payment", entity_id: i.ref,
          meta: { subscription_id: row.subscription_id, payment_id: row.payment_id, amount_cents: row.amount_cents, expected_cents: row.expected_cents, detail: row.detail },
        });
      }
    }
    if (novo && i.officeId && !SEM_AVISO_DE_PAGAMENTO.includes(i.kind)) {
      await avisar(sb, i.officeId, "Recebemos seu pagamento",
        "Estamos conferindo o pagamento antes de liberar o plano. Se precisar de algo, fale com o suporte; não é preciso pagar de novo.",
        "/app/escritorio?parte=plano");
    }
  } catch (e) {
    console.error("billing: recordBillingIssue", i.kind, i.ref, (e as Error).message);
  }
}
