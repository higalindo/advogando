import "server-only";
import { sendPush } from "@/lib/push";
import { funcaoPadrao, resolvePerms } from "@/lib/permissions";
import { fetchAllRows } from "@/components/app/financeiro/guard";
import { addDaysISO } from "@/components/app/financeiro/money";
import {
  CONTRATO_REAJUSTE_COLS, criarReajustePendente, sincronizarDivisao, type ContratoReajuste, type Sb,
} from "@/app/app/(shell)/financeiro/_lib/dados";

/**
 * Parte do cron diário do financeiro (migração 20261214000400_1; sem ela, não faz nada):
 *  4) Reajuste anual: contratos ativos cujo mês de aniversário é o mês corrente ganham um "reajuste pendente"
 *     (índice acumulado de 12 meses no SGS do Banco Central, ou percentual fixo). Nada muda nas parcelas até alguém
 *     confirmar em Contratos. Um por contrato e ano (índice único); índice ainda não divulgado → tenta no dia seguinte.
 *     Quem cuida de contratos (titular, sócios, membros com "fin.contratos") recebe aviso no sino e por push.
 *  5) Divisão de honorários: recebimentos dos últimos 7 dias sem a parte de cada pessoa (baixa feita por outro
 *     caminho, como o "Receber" simples ou o levantamento) ganham a divisão pela regra atual.
 */

type OfficeAccess = { id: string; status: string; trial_ends_at: string | null };
type Member = { office_id: string; user_id: string; role: string; can_finance?: boolean | null; function_key?: string | null };

const hasAccess = (o: OfficeAccess, now: number) =>
  o.status === "active" || o.status === "past_due" || (o.status === "trialing" && !!o.trial_ends_at && Date.parse(o.trial_ends_at) > now);

export async function rodarReajustesEDivisao(sb: Sb & { rpc?: unknown }, hoje: string): Promise<Record<string, unknown>> {
  // Migração aplicada?
  const probe = await sb.from("fin_adjustments").select("id").limit(1);
  if (probe.error) return { reajustes: "migração pendente" };

  const now = Date.now();
  const offices = (await fetchAllRows<OfficeAccess>((a, b) => sb.from("offices").select("id, status, trial_ends_at").order("id").range(a, b)))
    .filter((o) => hasAccess(o, now));
  const ativos = new Set(offices.map((o) => o.id));
  const refMes = hoje.slice(0, 7);
  const mes = Number(hoje.slice(5, 7));

  // 4) Reajustes do mês
  const contratos = (await fetchAllRows<ContratoReajuste>((a, b) => sb.from("fin_contracts").select(CONTRATO_REAJUSTE_COLS)
    .eq("status", "ativo").eq("adjust_month", mes).not("adjust_index", "is", null).order("id").range(a, b)))
    .filter((c) => ativos.has(c.office_id));
  const criadosPorOffice = new Map<string, string[]>();
  let indisponivel = 0, falhas = 0;
  for (const c of contratos) {
    try {
      const r = await criarReajustePendente(sb, c, refMes, hoje);
      if (r.criado) criadosPorOffice.set(c.office_id, [...(criadosPorOffice.get(c.office_id) ?? []), c.description]);
      else if (r.motivo === "índice indisponível") indisponivel++;
      else if (r.motivo === "erro ao gravar") falhas++;
    } catch {
      falhas++;
    }
  }

  let avisos = 0;
  if (criadosPorOffice.size) {
    const ids = [...criadosPorOffice.keys()];
    const members: Member[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const lote = ids.slice(i, i + 100);
      const full = await sb.from("office_members").select("office_id, user_id, role, can_finance, function_key").in("office_id", lote);
      if (!full.error) { members.push(...((full.data ?? []) as Member[])); continue; }
      const basic = await sb.from("office_members").select("office_id, user_id, role, can_finance").in("office_id", lote);
      members.push(...((basic.data ?? []) as Member[]));
    }
    const [rolesR, excR, profR] = await Promise.all([
      sb.from("office_roles").select("office_id, key, perms").in("office_id", ids),
      sb.from("member_permissions").select("office_id, user_id, perm, allowed").in("office_id", ids),
      sb.from("profiles").select("id, is_blocked").in("id", [...new Set(members.map((m) => m.user_id))]),
    ]);
    const customRoles = new Map(((rolesR.error ? [] : rolesR.data ?? []) as { office_id: string; key: string; perms: string[] | null }[]).map((r) => [`${r.office_id}|${r.key}`, r.perms ?? []]));
    const exc = new Map<string, { perm: string; allowed: boolean }[]>();
    for (const x of (excR.error ? [] : excR.data ?? []) as { office_id: string; user_id: string; perm: string; allowed: boolean }[]) {
      const k = `${x.office_id}|${x.user_id}`;
      exc.set(k, [...(exc.get(k) ?? []), { perm: x.perm, allowed: x.allowed }]);
    }
    const bloqueados = new Set(((profR.data ?? []) as { id: string; is_blocked: boolean | null }[]).filter((p) => p.is_blocked).map((p) => p.id));
    const cuidaDeContratos = (m: Member) => {
      if (bloqueados.has(m.user_id)) return false;
      if (m.role === "owner" || m.role === "admin") return true;
      if (m.can_finance === false) return false;
      const fk = m.function_key ?? null;
      const functionPerms = fk ? customRoles.get(`${m.office_id}|${fk}`) ?? funcaoPadrao(fk)?.perms ?? null : null;
      try {
        const perms = resolvePerms({ role: "member", functionPerms, exceptions: exc.get(`${m.office_id}|${m.user_id}`) ?? [] });
        return perms.has("fin.ver") && perms.has("fin.contratos");
      } catch {
        return false;
      }
    };
    const link = "/app/financeiro/contratos#reajustes";
    const notes: { user_id: string; office_id: string; title: string; body: string; link: string }[] = [];
    for (const m of members.filter(cuidaDeContratos)) {
      const lista = criadosPorOffice.get(m.office_id) ?? [];
      if (!lista.length) continue;
      const title = lista.length === 1 ? "Reajuste anual de contrato para confirmar" : `${lista.length} reajustes anuais de contratos para confirmar`;
      const body = `Calculamos o reajuste do aniversário${lista.length === 1 ? "" : "s"}. Nada muda nas parcelas até você confirmar em Financeiro › Contratos.`;
      notes.push({ user_id: m.user_id, office_id: m.office_id, title, body, link });
    }
    for (let i = 0; i < notes.length; i += 500) {
      const { error } = await sb.from("notifications").insert(notes.slice(i, i + 500));
      if (!error) avisos += Math.min(500, notes.length - i);
    }
    for (let i = 0; i < notes.length; i += 10) {
      await Promise.all(notes.slice(i, i + 10).map((n) => sendPush([n.user_id], { title: n.title, body: n.body, url: n.link }).catch(() => null)));
    }
  }

  // 5) Divisão dos recebimentos recentes (escritórios com alguma regra de divisão)
  const [comPadrao, comContrato] = await Promise.all([
    fetchAllRows<{ office_id: string }>((a, b) => sb.from("fin_settings").select("office_id").not("split_rules", "is", null).order("office_id").range(a, b)).catch(() => []),
    fetchAllRows<{ office_id: string }>((a, b) => sb.from("fin_contracts").select("office_id").not("split_rules", "is", null).order("id").range(a, b), 20_000).catch(() => []),
  ]);
  const comDivisao = [...new Set([...comPadrao, ...comContrato].map((r) => r.office_id))].filter((id) => ativos.has(id));
  let partes = 0;
  for (const officeId of comDivisao) {
    partes += (await sincronizarDivisao(sb, officeId, { de: addDaysISO(hoje, -7), ate: hoje })).gravadas;
  }

  return { reajustes: { contratos: contratos.length, criados: [...criadosPorOffice.values()].reduce((s, l) => s + l.length, 0), indisponivel, falhas, avisos }, divisao: { escritorios: comDivisao.length, partes } };
}
