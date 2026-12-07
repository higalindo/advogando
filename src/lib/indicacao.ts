import "server-only";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * Indique um colega (item 136).
 *  - Cada escritório tem um código (offices.referral_code). O link é /comecar?parceiro=<código>;
 *    o parâmetro fica guardado desde /comecar e é gravado em signup_leads.utm.parceiro no primeiro acesso (/api/onboarding).
 *  - No 1º pagamento do escritório indicado (webhook da Stripe), `qualifyReferral` registra a indicação
 *    e dá 1 mês de crédito para cada lado (offices.referral_credit_months), com as travas abaixo.
 *  - A indicação só vale pelo registro consumido no onboarding (gravado pela própria conta, com o e-mail dela).
 *  - O cron de cobrança usa o crédito sozinho na próxima renovação (1 mês por ciclo; src/lib/indicacao-credito.ts).
 *    Sem a migração 20261208000600_1 nada é consumido e a cobrança segue normal.
 */

export const REFERRAL_CODE_RE = /^[A-Z0-9]{6,12}$/;
export const REFERRAL_MAX_POR_ANO = 12;
export const REFERRAL_MAX_CREDITO = 24;

const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem 0/O e 1/I

function novoCodigo(n = 8) {
  const b = randomBytes(n);
  let s = "";
  for (let i = 0; i < n; i++) s += ALFABETO[b[i] % ALFABETO.length];
  return s;
}

/** Código de indicação do escritório; cria na primeira vez. Null se a migração ainda não rodou. */
export async function ensureReferralCode(officeId: string): Promise<string | null> {
  const sb = createAdminClient();
  const { data, error } = await sb.from("offices").select("referral_code").eq("id", officeId).maybeSingle();
  if (error || !data) return null;
  if (data.referral_code) return String(data.referral_code);
  for (let i = 0; i < 5; i++) {
    const code = novoCodigo();
    const { data: upd, error: uErr } = await sb.from("offices").update({ referral_code: code })
      .eq("id", officeId).is("referral_code", null).select("referral_code");
    if (!uErr && upd?.length) return code;
    if (!uErr) {
      // outra requisição gravou antes: usa o que ficou
      const { data: again } = await sb.from("offices").select("referral_code").eq("id", officeId).maybeSingle();
      if (again?.referral_code) return String(again.referral_code);
    }
    // erro de unicidade: tenta outro código
  }
  return null;
}

/** Soma crédito sem perder atualizações concorrentes (compare-and-swap: só grava se o valor lido não mudou). */
async function addCredit(sb: ReturnType<typeof createAdminClient>, officeId: string, months: number) {
  for (let i = 0; i < 5; i++) {
    const { data } = await sb.from("offices").select("referral_credit_months").eq("id", officeId).maybeSingle();
    if (!data) return;
    const atual = Number(data.referral_credit_months ?? 0);
    const novo = Math.min(REFERRAL_MAX_CREDITO, atual + months);
    if (novo === atual) return;
    const { data: upd, error } = await sb.from("offices").update({ referral_credit_months: novo })
      .eq("id", officeId).eq("referral_credit_months", atual).select("id");
    if (error) return;
    if (upd?.length) return; // gravou; se não, outro processo mudou o valor: relê e tenta de novo
  }
}

/** Janela para achar o lead consumido no onboarding do escritório (consumed_at perto de offices.created_at). */
const JANELA_LEAD_MS = 15 * 60_000;

async function notifyOffice(sb: ReturnType<typeof createAdminClient>, officeId: string, title: string, body: string) {
  const { data: ms } = await sb.from("office_members").select("user_id").eq("office_id", officeId).in("role", ["owner", "admin"]);
  const rows = (ms ?? []).map((m: { user_id: string }) => ({ user_id: m.user_id, office_id: officeId, title, body, link: "/app/escritorio?parte=indique" }));
  if (rows.length) await sb.from("notifications").insert(rows);
}

/**
 * Chamada no pagamento confirmado de um escritório. Idempotente (uma indicação por escritório indicado).
 * Nunca lança: erro aqui não pode derrubar o webhook de pagamento.
 */
export async function qualifyReferral(officeId: string): Promise<void> {
  try {
    const sb = createAdminClient();
    const { data: ja, error: jaErr } = await sb.from("referrals").select("id").eq("referred_office_id", officeId).maybeSingle();
    if (jaErr || ja) return; // tabela ausente ou já registrada

    const { data: office } = await sb.from("offices").select("id, created_by, created_at").eq("id", officeId).maybeSingle();
    if (!office?.created_by) return;
    const { data: prof } = await sb.from("profiles").select("email").eq("id", office.created_by).maybeSingle();
    const email = String(prof?.email ?? "").trim().toLowerCase();
    if (!email) return;

    // Só vale o registro CONSUMIDO no onboarding deste escritório (gravado pelo /api/onboarding da própria conta,
    // com o e-mail dela, na hora de criar o escritório). Registro de fora dessa janela não conta.
    const criado = new Date(String(office.created_at)).getTime();
    const { data: leads } = await sb.from("signup_leads").select("utm, oab_uf, oab_number, ip_hash, consumed_at")
      .eq("email", email).not("consumed_at", "is", null)
      .gte("consumed_at", new Date(criado - JANELA_LEAD_MS).toISOString())
      .lte("consumed_at", new Date(criado + JANELA_LEAD_MS).toISOString())
      .order("consumed_at", { ascending: true }).limit(1);
    type Lead = { utm: Record<string, unknown> | null; oab_uf: string | null; oab_number: string | null; ip_hash: string | null };
    const lead = ((leads ?? []) as Lead[])[0];
    if (!lead || !REFERRAL_CODE_RE.test(String(lead.utm?.parceiro ?? "").trim().toUpperCase())) return;
    const code = String(lead.utm?.parceiro).trim().toUpperCase();

    const { data: ref } = await sb.from("offices").select("id, status").eq("referral_code", code).maybeSingle();
    if (!ref) return; // código desconhecido (pode ser de parceiro comercial)

    let reason: string | null = null;
    if (ref.id === officeId) reason = "O escritório não pode indicar a si mesmo.";
    if (!reason) {
      const { data: mesmo } = await sb.from("office_members").select("user_id").eq("office_id", ref.id).eq("user_id", office.created_by).maybeSingle();
      if (mesmo) reason = "Quem assinou já faz parte da equipe de quem indicou.";
    }
    if (!reason && ref.status !== "active") reason = "Quem indicou não estava com a assinatura ativa.";
    if (!reason && lead.oab_uf && lead.oab_number) {
      const num = lead.oab_number.replace(/\D/g, "").replace(/^0+/, "");
      const { data: oabs } = await sb.from("oabs").select("number").eq("office_id", ref.id).eq("uf", lead.oab_uf);
      if ((oabs ?? []).some((o: { number: string }) => String(o.number).replace(/\D/g, "").replace(/^0+/, "") === num)) {
        reason = "A OAB de quem assinou já é monitorada por quem indicou.";
      }
    }
    if (!reason && lead.ip_hash) {
      // Autoindicação: o cadastro de quem indicou saiu da mesma rede (mesmo hash de IP).
      const { data: refOffice } = await sb.from("offices").select("created_by").eq("id", ref.id).maybeSingle();
      const { data: refProf } = refOffice?.created_by
        ? await sb.from("profiles").select("email").eq("id", refOffice.created_by).maybeSingle()
        : { data: null };
      const refEmail = String(refProf?.email ?? "").trim().toLowerCase();
      if (refEmail) {
        const { count } = await sb.from("signup_leads").select("id", { count: "exact", head: true })
          .eq("email", refEmail).eq("ip_hash", lead.ip_hash);
        if ((count ?? 0) > 0) reason = "O cadastro de quem assinou saiu da mesma rede de quem indicou.";
      }
    }
    if (!reason) {
      const { count } = await sb.from("referrals").select("id", { count: "exact", head: true })
        .eq("referrer_office_id", ref.id).eq("status", "liberada").gte("created_at", new Date(Date.now() - 365 * 86_400_000).toISOString());
      if ((count ?? 0) >= REFERRAL_MAX_POR_ANO) reason = `Limite de ${REFERRAL_MAX_POR_ANO} indicações premiadas por ano atingido.`;
    }

    const { error: insErr } = await sb.from("referrals").insert({
      referrer_office_id: ref.id, referred_office_id: officeId, code,
      status: reason ? "recusada" : "liberada", reason, reward_months: reason ? 0 : 1,
    });
    if (insErr) return; // corrida com outro evento do mesmo pagamento: o primeiro vence
    if (reason) return;

    await addCredit(sb, ref.id, 1);
    await addCredit(sb, officeId, 1);
    // O crédito é usado na próxima renovação pelo cron de cobrança (src/lib/indicacao-credito.ts).
    await notifyOffice(sb, ref.id, "Sua indicação assinou", "Registramos 1 mês de crédito para o seu escritório. Ele é usado na próxima renovação. Veja em Escritório › Indique.");
    await notifyOffice(sb, officeId, "Crédito de indicação registrado", "Seu escritório veio por indicação e ganhou 1 mês de crédito, usado na próxima renovação. Veja em Escritório › Indique.");
    await sb.from("activity_log").insert([
      { office_id: ref.id, user_id: null, action: "referral.rewarded", entity: "referral", entity_id: officeId, meta: { lado: "indicou", meses: 1 } },
      { office_id: officeId, user_id: null, action: "referral.rewarded", entity: "referral", entity_id: ref.id, meta: { lado: "indicado", meses: 1 } },
    ]);
  } catch (e) {
    console.error("qualifyReferral", (e as Error).message);
  }
}
