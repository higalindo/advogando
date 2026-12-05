import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/server";
import { sendPush } from "@/lib/push";
import { hojeBR } from "@/lib/sync";
import { funcaoPadrao, resolvePerms } from "@/lib/permissions";
import { fetchAllRows } from "@/components/app/financeiro/guard";
import { CONTRACT_COLS, HORIZONTE_MENSAL_DIAS, gerarParcelas, type ContractRow } from "@/components/app/financeiro/contracts";
import { addDaysISO, brl } from "@/components/app/financeiro/money";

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
 */

type OfficeAccess = { id: string; status: string; trial_ends_at: string | null };
type Settings = { office_id: string; reminders_enabled: boolean; remind_before_days: number; remind_on_due: boolean; remind_after_days: number[] | null };
type Entry = { id: string; office_id: string; description: string; open_cents: number; due_date: string; clients: { name: string } | { name: string }[] | null };
type Member = { office_id: string; user_id: string; role: string; can_finance?: boolean | null; function_key?: string | null };

const PADRAO = { reminders_enabled: true, remind_before_days: 3, remind_on_due: true, remind_after_days: [1, 7, 15] };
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

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await run());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.slice(0, 300) }, { status: 500 });
  }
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
  const { data: stRows, error: stErr } = await sb.from("fin_settings").select("office_id, reminders_enabled, remind_before_days, remind_on_due, remind_after_days");
  if (stErr) throw new Error(stErr.message);
  const settings = new Map(((stRows ?? []) as Settings[]).map((s) => [s.office_id, s]));
  const regra = (officeId: string) => {
    const s = settings.get(officeId);
    return s ? { ...s, remind_after_days: (s.remind_after_days ?? []).map(Number) } : { office_id: officeId, ...PADRAO };
  };
  const comAviso = offices.filter((o) => regra(o.id).reminders_enabled);
  if (!comAviso.length) return { hoje, parcelas, falhasContrato, avisos: 0 };

  const maxAfter = Math.max(1, ...comAviso.map((o) => Math.max(0, ...regra(o.id).remind_after_days)));
  const maxBefore = Math.max(0, ...comAviso.map((o) => regra(o.id).remind_before_days));
  const entries = await fetchAllRows<Entry>((a, b) => sb.from("financial_entries")
    .select("id, office_id, description, open_cents, due_date, clients(name)")
    .eq("kind", "receita").gt("open_cents", 0).gte("due_date", addDaysISO(hoje, -maxAfter)).lte("due_date", addDaysISO(hoje, maxBefore))
    .order("id").range(a, b));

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
    else if (d < 0 && r.remind_after_days.includes(-d)) it = { e, kind: "atraso", dias: -d };
    if (!it) continue;
    const l = porOffice.get(e.office_id) ?? [];
    l.push(it);
    porOffice.set(e.office_id, l);
  }
  if (!porOffice.size) return { hoje, parcelas, falhasContrato, avisos: 0 };

  // Quem recebe em cada escritório
  const officeIds = [...porOffice.keys()];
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

  const cuidaDoFinanceiro = (m: Member): boolean => {
    if (m.role === "owner" || m.role === "admin") return true;
    if (m.can_finance === false) return false;
    const fk = m.function_key ?? null;
    // Função ajustada pelo escritório > função padrão > padrão do papel (resolvePerms, com functionPerms null)
    const functionPerms = fk ? customRoles.get(`${m.office_id}|${fk}`) ?? funcaoPadrao(fk)?.perms ?? null : null;
    try {
      const perms = resolvePerms({ role: "member", functionPerms, exceptions: exc.get(`${m.office_id}|${m.user_id}`) ?? [] });
      return perms.has("fin.ver") && (perms.has("fin.lancar") || perms.has("fin.baixar"));
    } catch {
      return false;
    }
  };

  // Reserva o envio do dia (um resumo por pessoa e escritório)
  const wanted = members.filter((m) => porOffice.has(m.office_id) && cuidaDoFinanceiro(m));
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
    const title = `Cobranças: ${partes.join(", ")} (${brl(total)})`;
    const linha = (i: Item) => {
      const cl = Array.isArray(i.e.clients) ? i.e.clients[0] : i.e.clients;
      const quando = i.kind === "hoje" ? "hoje" : i.kind === "antes" ? `em ${i.dias} dias` : `atrasado ${i.dias} dias`;
      return `${cl?.name ? short(cl.name, 30) : short(i.e.description)} ${brl(i.e.open_cents)} (${quando})`;
    };
    const body = items.slice(0, 3).map(linha).join("; ") + (items.length > 3 ? `; e mais ${items.length - 3}.` : ".");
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
  return { hoje, parcelas, falhasContrato, escritorios: porOffice.size, avisos: notes.length };
}
