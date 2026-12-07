import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/server";
import { sendPush } from "@/lib/push";
import { hojeBR } from "@/lib/sync";
import { funcaoPadrao, resolvePerms } from "@/lib/permissions";
import { fetchAllRows } from "@/components/app/financeiro/guard";
import { CONTRACT_COLS, HORIZONTE_MENSAL_DIAS, gerarParcelas, type ContractRow } from "@/components/app/financeiro/contracts";
import { addDaysISO, brl } from "@/components/app/financeiro/money";
import { rodarReajustesEDivisao } from "./reajuste";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Cron diário do financeiro (vercel.json: "30 10 * * *" = 7h30 de Brasília).
 *  1) Contratos mensais ativos: gera as mensalidades até hoje + 92 dias.
 *  2) Régua de avisos INTERNOS (nada vai para o cliente): para cada escritório com avisos ligados
 *     (fin_settings.reminders_enabled; sem configuração = ligado, 3 dias antes, no dia, 1/7/15 depois),
 *     um resumo por pessoa que cuida do financeiro, no sino e por push. Idempotente por dia (fin_reminder_log).
 * Quem recebe: titular e sócios, e membros com acesso ao financeiro cuja função permite lançar ou dar baixa.
 *  3) Repasses atrasados (fin_settings.remind_transfer_days, padrão 5): levantamentos "a repassar" com saldo do
 *     cliente há mais de N dias entram num aviso próprio, só para quem pode registrar pagamentos (fin.baixar).
 * Ajustes (migração 20261210000700_1): atrasos de 2+ dias com contato registrado depois do vencimento ficam de fora
 * (remind_after_no_contact) e o texto pode trazer só contagens, sem nomes nem valores (remind_counts_only).
 */

type OfficeAccess = { id: string; status: string; trial_ends_at: string | null };
type Settings = {
  office_id: string; reminders_enabled: boolean; remind_before_days: number; remind_on_due: boolean; remind_after_days: number[] | null;
  remind_after_no_contact?: boolean | null; remind_transfer_days?: number | null; remind_counts_only?: boolean | null;
};
type Entry = { id: string; office_id: string; description: string; open_cents: number; due_date: string; last_contact_at?: string | null; clients: { name: string } | { name: string }[] | null };
type Repasse = { id: string; office_id: string; client_cents: number; received_on: string; clients: { name: string } | { name: string }[] | null };
type Member = { office_id: string; user_id: string; role: string; can_finance?: boolean | null; function_key?: string | null };

const PADRAO = { reminders_enabled: true, remind_before_days: 3, remind_on_due: true, remind_after_days: [1, 7, 15], remind_after_no_contact: true, remind_transfer_days: 5, remind_counts_only: true };
const SETTINGS_BASE = "office_id, reminders_enabled, remind_before_days, remind_on_due, remind_after_days";
const diff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const short = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function hasAccess(o: OfficeAccess, now: number) {
  return o.status === "active" || o.status === "past_due" || (o.status === "trialing" && !!o.trial_ends_at && Date.parse(o.trial_ends_at) > now);
}

function chunks<T>(arr: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let base: Record<string, unknown> | null = null;
  let erro: string | null = null;
  try {
    base = await run();
  } catch (e) {
    erro = (e as Error).message.slice(0, 300);
  }
  // 4) Reajuste anual e 5) divisão de honorários (reajuste.ts): independentes da régua; falha aqui não derruba o resto.
  const extra = await rodarReajustesEDivisao(createAdminClient(), hojeBR()).catch((e) => ({ reajustes: `falhou: ${(e as Error).message.slice(0, 200)}` }));
  // 5xx faz o comAlertaDeFalha avisar os admins (a exceção já foi capturada aqui).
  const r = (extra as { reajustes?: unknown }).reajustes;
  const reajusteFalhou = typeof r === "string" && r.startsWith("falhou");
  if (erro || reajusteFalhou) return NextResponse.json({ ...(erro ? { error: erro } : {}), ...extra }, { status: 500 });
  return NextResponse.json({ ...base, ...extra });
}

async function run() {
  const sb = createAdminClient();
  const hoje = hojeBR();
  const now = Date.now();

  const offices = (await fetchAllRows<OfficeAccess>((a, b) => sb.from("offices").select("id, status, trial_ends_at").order("id").range(a, b)))
    .filter((o) => hasAccess(o, now));
  const ativos = new Set(offices.map((o) => o.id));

  // 1) Mensalidades de contratos
  const horizonte = addDaysISO(hoje, HORIZONTE_MENSAL_DIAS);
  const contratos = (await fetchAllRows<ContractRow>((a, b) => sb.from("fin_contracts").select(CONTRACT_COLS)
    .eq("kind", "mensal").eq("status", "ativo").order("id").range(a, b)))
    .filter((c) => ativos.has(c.office_id) && (!c.generated_until || c.generated_until < horizonte) && (!c.end_date || !c.generated_until || c.generated_until < c.end_date));
  let parcelas = 0, falhasContrato = 0;
  for (const c of contratos) {
    const r = await gerarParcelas(sb, c, hoje);
    if (r.ok) parcelas += r.criadas; else falhasContrato++;
  }

  // 2) Régua de avisos internos
  // Colunas novas da régua (migração de paridade); sem elas, relê as antigas e usa o padrão.
  let stQ = await sb.from("fin_settings").select(`${SETTINGS_BASE}, remind_after_no_contact, remind_transfer_days, remind_counts_only`);
  const temColunasNovas = !stQ.error;
  if (stQ.error) stQ = await sb.from("fin_settings").select(SETTINGS_BASE);
  if (stQ.error) throw new Error(stQ.error.message);
  const settings = new Map(((stQ.data ?? []) as Settings[]).map((s) => [s.office_id, s]));
  const regra = (officeId: string) => {
    const s = settings.get(officeId);
    if (!s) return { office_id: officeId, ...PADRAO };
    return {
      ...s, remind_after_days: (s.remind_after_days ?? []).map(Number),
      remind_after_no_contact: s.remind_after_no_contact ?? PADRAO.remind_after_no_contact,
      remind_transfer_days: Number(s.remind_transfer_days ?? PADRAO.remind_transfer_days),
      remind_counts_only: s.remind_counts_only ?? PADRAO.remind_counts_only,
    };
  };
  const comAviso = offices.filter((o) => regra(o.id).reminders_enabled);
  if (!comAviso.length) return { hoje, parcelas, falhasContrato, avisos: 0 };

  const maxAfter = Math.max(1, ...comAviso.map((o) => Math.max(0, ...regra(o.id).remind_after_days)));
  const maxBefore = Math.max(0, ...comAviso.map((o) => regra(o.id).remind_before_days));
  const entries = await fetchAllRows<Entry>((a, b) => sb.from("financial_entries")
    .select("id, office_id, description, open_cents, due_date, last_contact_at, clients(name)")
    .eq("kind", "receita").gt("open_cents", 0).gte("due_date", addDaysISO(hoje, -maxAfter)).lte("due_date", addDaysISO(hoje, maxBefore))
    .order("id").range(a, b));

  // 3) Repasses parados: um corte por escritório (hoje - N dias); busca até o maior corte e filtra por escritório.
  const comRepasse = temColunasNovas ? comAviso.filter((o) => regra(o.id).remind_transfer_days > 0) : [];
  const repassesPorOffice = new Map<string, (Repasse & { dias: number })[]>();
  if (comRepasse.length) {
    const corteMax = addDaysISO(hoje, -Math.min(...comRepasse.map((o) => regra(o.id).remind_transfer_days)));
    const repasses = await fetchAllRows<Repasse>((a, b) => sb.from("fin_levantamentos")
      .select("id, office_id, client_cents, received_on, clients(name)")
      .eq("transfer_status", "a_repassar").gt("client_cents", 0).lte("received_on", corteMax)
      .in("office_id", comRepasse.map((o) => o.id).slice(0, 500))
      .order("id").range(a, b)).catch(() => [] as Repasse[]);
    for (const r of repasses) {
      const dias = diff(hoje, r.received_on);
      if (dias < regra(r.office_id).remind_transfer_days) continue;
      const l = repassesPorOffice.get(r.office_id) ?? [];
      l.push({ ...r, dias });
      repassesPorOffice.set(r.office_id, l);
    }
  }

  type Item = { e: Entry; kind: "antes" | "hoje" | "atraso"; dias: number };
  const porOffice = new Map<string, Item[]>();
  for (const e of entries) {
    if (!ativos.has(e.office_id)) continue;
    const r = regra(e.office_id);
    if (!r.reminders_enabled) continue;
    const d = diff(e.due_date, hoje); // >0 faltam d dias; <0 atrasado
    let it: Item | null = null;
    if (d === 0 && r.remind_on_due) it = { e, kind: "hoje", dias: 0 };
    else if (d > 0 && r.remind_before_days > 0 && d === r.remind_before_days) it = { e, kind: "antes", dias: d };
    else if (d < 0 && r.remind_after_days.includes(-d)) {
      // Já houve contato depois do vencimento: atrasos de 2+ dias saem do aviso (se o escritório quiser).
      const contatou = !!e.last_contact_at && e.last_contact_at.slice(0, 10) >= e.due_date;
      if (!(r.remind_after_no_contact && -d >= 2 && contatou)) it = { e, kind: "atraso", dias: -d };
    }
    if (!it) continue;
    const l = porOffice.get(e.office_id) ?? [];
    l.push(it);
    porOffice.set(e.office_id, l);
  }
  if (!porOffice.size && !repassesPorOffice.size) return { hoje, parcelas, falhasContrato, avisos: 0 };

  // Quem recebe em cada escritório
  const officeIds = [...new Set([...porOffice.keys(), ...repassesPorOffice.keys()])];
  let members: Member[] = [];
  for (const ids of chunks(officeIds, 100)) {
    // function_key vem da migração da equipe; sem ela, cai para as colunas básicas
    const full = await sb.from("office_members").select("office_id, user_id, role, can_finance, function_key").in("office_id", ids);
    if (!full.error) { members.push(...((full.data ?? []) as Member[])); continue; }
    const basic = await sb.from("office_members").select("office_id, user_id, role, can_finance").in("office_id", ids);
    if (basic.error) throw new Error(basic.error.message);
    members.push(...((basic.data ?? []) as Member[]));
  }
  const [rolesR, excR, profR] = await Promise.all([
    sb.from("office_roles").select("office_id, key, perms").in("office_id", officeIds),
    sb.from("member_permissions").select("office_id, user_id, perm, allowed").in("office_id", officeIds),
    sb.from("profiles").select("id, is_blocked").in("id", [...new Set(members.map((m) => m.user_id))]),
  ]);
  const customRoles = new Map(((rolesR.error ? [] : rolesR.data ?? []) as { office_id: string; key: string; perms: string[] | null }[]).map((r) => [`${r.office_id}|${r.key}`, r.perms ?? []]));
  const exc = new Map<string, { perm: string; allowed: boolean }[]>();
  for (const x of (excR.error ? [] : excR.data ?? []) as { office_id: string; user_id: string; perm: string; allowed: boolean }[]) {
    const k = `${x.office_id}|${x.user_id}`;
    exc.set(k, [...(exc.get(k) ?? []), { perm: x.perm, allowed: x.allowed }]);
  }
  const bloqueados = new Set(((profR.data ?? []) as { id: string; is_blocked: boolean | null }[]).filter((p) => p.is_blocked).map((p) => p.id));
  members = members.filter((m) => !bloqueados.has(m.user_id));

  const permsFin = (m: Member): { lancar: boolean; baixar: boolean } => {
    if (m.role === "owner" || m.role === "admin") return { lancar: true, baixar: true };
    if (m.can_finance === false) return { lancar: false, baixar: false };
    const fk = m.function_key ?? null;
    // Função ajustada pelo escritório > função padrão > padrão do papel (resolvePerms, com functionPerms null)
    const functionPerms = fk ? customRoles.get(`${m.office_id}|${fk}`) ?? funcaoPadrao(fk)?.perms ?? null : null;
    try {
      const perms = resolvePerms({ role: "member", functionPerms, exceptions: exc.get(`${m.office_id}|${m.user_id}`) ?? [] });
      if (!perms.has("fin.ver")) return { lancar: false, baixar: false };
      return { lancar: perms.has("fin.lancar"), baixar: perms.has("fin.baixar") };
    } catch {
      return { lancar: false, baixar: false };
    }
  };
  const recebeCobranca = (m: Member) => { const p = permsFin(m); return porOffice.has(m.office_id) && (p.lancar || p.baixar); };
  const recebeRepasse = (m: Member) => repassesPorOffice.has(m.office_id) && permsFin(m).baixar;

  // Reserva o envio do dia (um resumo por pessoa e escritório)
  const wanted = members.filter((m) => recebeCobranca(m) || recebeRepasse(m));
  const claimed = new Set<string>();
  for (const rows of chunks(wanted.map((m) => ({ office_id: m.office_id, user_id: m.user_id, sent_on: hoje })), 500)) {
    const { data, error } = await sb.from("fin_reminder_log").upsert(rows, { onConflict: "office_id,user_id,sent_on", ignoreDuplicates: true }).select("office_id, user_id");
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { office_id: string; user_id: string }[]) claimed.add(`${r.office_id}|${r.user_id}`);
  }

  const notes: { user_id: string; office_id: string; title: string; body: string; link: string }[] = [];
  const pushes: { userId: string; title: string; body: string; url: string }[] = [];
  for (const m of wanted) {
    if (!claimed.has(`${m.office_id}|${m.user_id}`)) continue;
    const soContagens = regra(m.office_id).remind_counts_only && temColunasNovas;
    const nomeCliente = (c: { name: string } | { name: string }[] | null) => (Array.isArray(c) ? c[0] : c)?.name ?? null;
    if (recebeRepasse(m)) {
      const reps = (repassesPorOffice.get(m.office_id) ?? []).slice().sort((a, b) => b.dias - a.dias || b.client_cents - a.client_cents);
      const totalRep = reps.reduce((s, r) => s + r.client_cents, 0);
      const titleRep = `Repasses: ${plural(reps.length, "parado", "parados")} há mais de ${regra(m.office_id).remind_transfer_days} dias`;
      const bodyRep = soContagens
        ? `${plural(reps.length, "levantamento espera", "levantamentos esperam")} repasse ao cliente. O mais antigo caiu há ${reps[0].dias} dias.`
        : reps.slice(0, 3).map((r) => `${short(nomeCliente(r.clients) ?? "Cliente", 30)} ${brl(r.client_cents)} (há ${r.dias} dias)`).join("; ")
          + (reps.length > 3 ? `; e mais ${reps.length - 3}.` : ".") + ` Total: ${brl(totalRep)}.`;
      const linkRep = "/app/financeiro?tab=levantamentos&repasse=a_repassar";
      notes.push({ user_id: m.user_id, office_id: m.office_id, title: titleRep, body: bodyRep, link: linkRep });
      pushes.push({ userId: m.user_id, title: titleRep, body: bodyRep, url: linkRep });
    }
    if (!recebeCobranca(m)) continue;
    const items = (porOffice.get(m.office_id) ?? []).slice().sort((a, b) =>
      (a.kind === "atraso" ? 0 : a.kind === "hoje" ? 1 : 2) - (b.kind === "atraso" ? 0 : b.kind === "hoje" ? 1 : 2) || b.e.open_cents - a.e.open_cents);
    const atrasados = items.filter((i) => i.kind === "atraso").length;
    const hojeN = items.filter((i) => i.kind === "hoje").length;
    const antes = items.filter((i) => i.kind === "antes").length;
    const total = items.reduce((s, i) => s + i.e.open_cents, 0);
    const partes = [
      hojeN ? plural(hojeN, "vence hoje", "vencem hoje") : null,
      atrasados ? plural(atrasados, "atrasado", "atrasados") : null,
      antes ? plural(antes, "vence em breve", "vencem em breve") : null,
    ].filter(Boolean);
    const title = soContagens ? `Cobranças: ${partes.join(", ")}` : `Cobranças: ${partes.join(", ")} (${brl(total)})`;
    const linha = (i: Item) => {
      const cl = Array.isArray(i.e.clients) ? i.e.clients[0] : i.e.clients;
      const quando = i.kind === "hoje" ? "hoje" : i.kind === "antes" ? `em ${i.dias} dias` : `atrasado ${i.dias} dias`;
      return `${cl?.name ? short(cl.name, 30) : short(i.e.description)} ${brl(i.e.open_cents)} (${quando})`;
    };
    const body = soContagens
      ? `${plural(items.length, "título pede", "títulos pedem")} atenção hoje. Abra o financeiro para ver quem cobrar.`
      : items.slice(0, 3).map(linha).join("; ") + (items.length > 3 ? `; e mais ${items.length - 3}.` : ".");
    const link = atrasados ? "/app/financeiro?tab=receber&situacao=vencidos" : "/app/financeiro?tab=receber";
    notes.push({ user_id: m.user_id, office_id: m.office_id, title, body, link });
    pushes.push({ userId: m.user_id, title, body, url: link });
  }

  for (const rows of chunks(notes, 500)) {
    const { error } = await sb.from("notifications").insert(rows);
    if (error) throw new Error(error.message);
  }
  for (const group of chunks(pushes, 10)) {
    await Promise.all(group.map((p) => sendPush([p.userId], { title: p.title, body: p.body, url: p.url }).catch(() => null)));
  }
  return { hoje, parcelas, falhasContrato, escritorios: officeIds.length, avisos: notes.length };
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma (1 alerta por cron a cada 6 h). */
export const GET = comAlertaDeFalha("financeiro", executar);
