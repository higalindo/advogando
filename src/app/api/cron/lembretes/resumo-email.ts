import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { enviarEmail } from "@/lib/email";
import { emailResumoManha } from "@/lib/email-templates";
import { APP_URL } from "@/lib/site";
import { defaultFunctionKey } from "@/lib/permissions";
import { FILTRO_SEM_TRIAGEM } from "@/lib/djen-triagem";
import {
  addDias, desdeUltimo, idempotenciaResumo, linkSaida, montarResumo, podeVerPublicacoes, prefResumoEmail, recebeResumoEmail,
  resumoEmailAtivo, segredoResumoEmail, type CompromissoResumo, type PrazoResumo, type PubResumo,
} from "@/lib/resumo-email";

/**
 * Resumo da manhã por E-MAIL, chamado pelo cron de lembretes (route.ts) nas rodadas da manhã.
 * Regras puras (quem recebe, conteúdo, link de saída) em src/lib/resumo-email.ts; modelo em src/lib/email-templates.ts.
 *
 *  - Ligado só com RESEND_API_KEY e EMAIL_RESUMO_ATIVO=1 (sem isso, sai sem consultar nada).
 *  - Hora: a mesma do resumo por push (horaResumo da pessoa no escritório). Sai na primeira rodada em que a hora
 *    chegou (de hora em hora até 11h, recuperando rodada perdida); manual (?slot=manha) manda para todos.
 *  - No máximo 1 e-mail por pessoa por dia, juntando todos os escritórios: reserva em resumo_email_envios
 *    (migração 20261214000200_1) + Idempotency-Key do Resend. Sem a tabela, NÃO envia (não há como evitar repetição).
 *  - Falha de envio (erro/timeout do Resend) desfaz a reserva: a próxima rodada da manhã tenta de novo.
 *  - Nada a contar (sem prazo na semana, sem compromisso hoje, sem publicação nova e nada a confirmar): não envia.
 */

type Equipe = Map<string, { all: Set<string>; socios: string[] }>;
type PrefsPessoa = { blocked: boolean; enabled: boolean; digest: boolean; raw: unknown } | undefined;
type PrazoLinha = {
  id: string; office_id: string; title: string; data_fim: string | null; publication_id: string | null;
  processes: { numero_mask: string | null } | null;
};
type EventoLinha = { id: string; office_id: string; title: string; kind: string; starts_at: string; all_day: boolean; location?: string | null };

export type ContextoResumoEmail<D extends PrazoLinha, E extends EventoLinha> = {
  hoje: string; hora: number; manual: boolean; now: number;
  team: Equipe;
  prefs: (u: string) => PrefsPessoa;
  horaResumo: (u: string, officeId: string) => number;
  deadlines: D[]; recipientsOf: (d: D) => string[];
  events: E[]; eventRecipients: (e: E) => string[];
};

const CHUNK = 200;
const chunks = <T,>(arr: T[], n: number) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

export async function enviarResumosEmail<D extends PrazoLinha, E extends EventoLinha>(
  sb: SupabaseClient, c: ContextoResumoEmail<D, E>,
): Promise<{ emails: number; candidatos?: number; desligado?: true; erro?: string }> {
  if (!resumoEmailAtivo({ EMAIL_RESUMO_ATIVO: process.env.EMAIL_RESUMO_ATIVO, RESEND_API_KEY: process.env.RESEND_API_KEY })) return { emails: 0, desligado: true };
  const segredo = segredoResumoEmail({ RESUMO_EMAIL_SEGREDO: process.env.RESUMO_EMAIL_SEGREDO, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY });
  if (!segredo) return { emails: 0, erro: "sem segredo para o link de saída" };

  // 1) Quem já está na hora (em algum escritório) e pode receber
  const escritoriosDe = new Map<string, string[]>();
  for (const [officeId, t] of c.team) {
    for (const u of t.all) {
      const l = escritoriosDe.get(u) ?? [];
      l.push(officeId);
      escritoriosDe.set(u, l);
    }
  }
  const naHora = [...escritoriosDe].filter(([u, os]) => !c.prefs(u)?.blocked && (c.manual || os.some((o) => c.hora >= c.horaResumo(u, o)))).map(([u]) => u);
  if (!naHora.length) return { emails: 0, candidatos: 0 };

  // 2) Já enviado hoje? (sem a tabela da migração, para aqui sem enviar)
  const jaEnviado = new Set<string>();
  for (const ids of chunks(naHora, CHUNK)) {
    const { data, error } = await sb.from("resumo_email_envios").select("user_id").eq("sent_on", c.hoje).in("user_id", ids);
    if (error) return { emails: 0, erro: `resumo_email_envios: ${error.message.slice(0, 100)}` };
    for (const r of (data ?? []) as { user_id: string }[]) jaEnviado.add(r.user_id);
  }
  const pendentes = naHora.filter((u) => !jaEnviado.has(u));
  if (!pendentes.length) return { emails: 0, candidatos: 0 };

  // 3) Push ativo (assinatura válida e VAPID configurado: sem VAPID, ninguém recebe push) e e-mail de cada pessoa
  const vapid = !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && !!process.env.VAPID_PRIVATE_KEY;
  const comPush = new Set<string>();
  const perfil = new Map<string, { email: string | null; nome: string | null }>();
  for (const ids of chunks(pendentes, CHUNK)) {
    if (vapid) {
      const { data, error } = await sb.from("push_subscriptions").select("user_id").in("user_id", ids);
      // Sem saber quem tem push, trata todos como "com push": só recebe quem escolheu o e-mail.
      if (error) ids.forEach((u) => comPush.add(u));
      else for (const r of (data ?? []) as { user_id: string }[]) comPush.add(r.user_id);
    }
    const { data: ps, error: pe } = await sb.from("profiles").select("id, email, full_name").in("id", ids);
    if (pe) return { emails: 0, erro: `profiles: ${pe.message.slice(0, 100)}` };
    for (const p of (ps ?? []) as { id: string; email: string | null; full_name: string | null }[]) perfil.set(p.id, { email: p.email, nome: p.full_name });
  }
  const recebe = pendentes.filter((u) => {
    const pr = c.prefs(u);
    return recebeResumoEmail({
      pref: prefResumoEmail(pr?.raw), temPush: comPush.has(u),
      resumoLigado: pr?.enabled !== false && pr?.digest !== false, bloqueado: !!pr?.blocked, email: perfil.get(u)?.email,
    });
  });
  if (!recebe.length) return { emails: 0, candidatos: 0 };

  // 4) "Desde o último resumo" de cada pessoa (últimos 7 dias)
  const ultimo = new Map<string, string>();
  for (const ids of chunks(recebe, CHUNK)) {
    const { data } = await sb.from("resumo_email_envios").select("user_id, sent_at")
      .in("user_id", ids).gte("sent_on", addDias(c.hoje, -7)).lt("sent_on", c.hoje).order("sent_at", { ascending: false });
    for (const r of (data ?? []) as { user_id: string; sent_at: string }[]) if (!ultimo.has(r.user_id)) ultimo.set(r.user_id, r.sent_at);
  }
  const desde = new Map(recebe.map((u) => [u, desdeUltimo(ultimo.get(u), c.now)]));
  const desdeMin = [...desde.values()].sort()[0];

  // 5) Por escritório: publicações novas, prazos a confirmar e nome
  const offices = [...new Set(recebe.flatMap((u) => escritoriosDe.get(u) ?? []))];
  const pubsDe = new Map<string, PubResumo[]>();
  const aConfirmarDe = new Map<string, number>();
  const autoRevisarDe = new Map<string, number>();
  const nomeDe: Record<string, string> = {};
  type PubLinha = { id: string; office_id: string; created_at: string; numero_processo_mask: string | null; tribunal: string | null; ai_title: string | null; ai_summary: string | null; tipo_comunicacao: string | null };
  for (const grupo of chunks(offices, 10)) {
    await Promise.all(grupo.map(async (o) => {
      const base = () => sb.from("publications")
        .select("id, office_id, created_at, numero_processo_mask, tribunal, ai_title, ai_summary, tipo_comunicacao")
        .eq("office_id", o).gte("created_at", desdeMin)
        // Fora as que a triagem da primeira captura mandou direto para "Lidas" (prazo já vencido na entrada):
        // não são novidade para ninguém (src/lib/djen-triagem.ts). ai_json sem a chave, em lista ou nulo: entra.
        .is(FILTRO_SEM_TRIAGEM, null);
      let r = await base().eq("ativo", true).order("created_at", { ascending: false }).limit(60);
      if (r.error) r = await base().order("created_at", { ascending: false }).limit(60);
      pubsDe.set(o, ((r.data ?? []) as PubLinha[]).map((p) => ({
        id: p.id, officeId: p.office_id, criadaEm: p.created_at, processo: p.numero_processo_mask, tribunal: p.tribunal,
        titulo: p.ai_title, resumo: p.ai_summary, tipo: p.tipo_comunicacao,
      })));
      const [a, au] = await Promise.all([
        sb.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", o).eq("status", "sugerido"),
        // Agendados automaticamente sem revisão. Sem a coluna auto_agendado (migração pendente), conta 0.
        sb.from("deadlines").select("id", { count: "exact", head: true }).eq("office_id", o).eq("status", "confirmado").eq("auto_agendado", true).is("revisado_em", null),
      ]);
      aConfirmarDe.set(o, a.count ?? 0);
      autoRevisarDe.set(o, au.error ? 0 : au.count ?? 0);
    }));
  }
  for (const ids of chunks(offices, CHUNK)) {
    const { data } = await sb.from("offices").select("id, name").in("id", ids);
    for (const r of (data ?? []) as { id: string; name: string | null }[]) if (r.name) nomeDe[r.id] = r.name;
  }

  // 5b) Quem pode ver publicações (pub.ver) em cada escritório. O e-mail sai pela service role, então a regra das
  //     telas é repetida aqui; se a leitura falhar, ninguém recebe publicações (só prazos e compromissos).
  const verPubs = new Set<string>(); // `${office}|${user}`
  for (const ids of chunks(offices, 100)) {
    type Membro = { office_id: string; user_id: string; role: string; function_key?: string | null };
    let mem: { data: unknown; error: { message: string } | null } = await sb.from("office_members").select("office_id, user_id, role, function_key").in("office_id", ids);
    if (mem.error) mem = await sb.from("office_members").select("office_id, user_id, role").in("office_id", ids);
    if (mem.error) continue;
    const [rolesR, excR] = await Promise.all([
      sb.from("office_roles").select("office_id, key, perms").in("office_id", ids),
      sb.from("member_permissions").select("office_id, user_id, perm, allowed").in("office_id", ids),
    ]);
    if (excR.error && !/does not exist|schema cache/i.test(excR.error.message)) continue;
    const personalizada = new Map(((rolesR.error ? [] : rolesR.data ?? []) as { office_id: string; key: string; perms: string[] | null }[])
      .map((r) => [`${r.office_id}|${r.key}`, r.perms ?? []]));
    const excecoes = new Map<string, { perm: string; allowed: boolean }[]>();
    for (const x of (excR.error ? [] : excR.data ?? []) as { office_id: string; user_id: string; perm: string; allowed: boolean }[]) {
      const k = `${x.office_id}|${x.user_id}`;
      excecoes.set(k, [...(excecoes.get(k) ?? []), { perm: x.perm, allowed: x.allowed }]);
    }
    for (const m of (mem.data ?? []) as Membro[]) {
      const key = m.function_key || defaultFunctionKey(m.role);
      const ok = podeVerPublicacoes({
        role: m.role, functionKey: m.function_key ?? null,
        funcaoPersonalizada: personalizada.get(`${m.office_id}|${key}`) ?? null,
        excecoes: excecoes.get(`${m.office_id}|${m.user_id}`) ?? [],
      });
      if (ok) verPubs.add(`${m.office_id}|${m.user_id}`);
    }
  }

  // 6) Prazos e compromissos de cada pessoa (mesma regra de destinatário do push)
  const fimSemana = addDias(c.hoje, 6);
  const prazosDe = new Map<string, PrazoResumo[]>();
  for (const d of c.deadlines) {
    if (!d.data_fim || d.data_fim < c.hoje || d.data_fim > fimSemana) continue;
    for (const u of c.recipientsOf(d)) {
      const l = prazosDe.get(u) ?? [];
      l.push({ id: d.id, officeId: d.office_id, titulo: d.title, dataFim: d.data_fim, processo: d.processes?.numero_mask ?? null, publicationId: d.publication_id });
      prazosDe.set(u, l);
    }
  }
  const compromissosDe = new Map<string, CompromissoResumo[]>();
  for (const e of c.events) {
    for (const u of c.eventRecipients(e)) {
      const l = compromissosDe.get(u) ?? [];
      l.push({ id: e.id, officeId: e.office_id, titulo: e.title, tipo: e.kind, inicio: e.starts_at, diaInteiro: e.all_day, local: e.location ?? null });
      compromissosDe.set(u, l);
    }
  }

  // 7) Monta; só reserva quem tem algo a contar
  const prontos: { u: string; email: string; msg: ReturnType<typeof emailResumoManha> }[] = [];
  for (const u of recebe) {
    const os = escritoriosDe.get(u) ?? [];
    const corte = desde.get(u)!;
    const r = montarResumo({
      nome: perfil.get(u)?.nome, hoje: c.hoje, appUrl: APP_URL, linkSair: linkSaida(APP_URL, u, segredo),
      publicacoes: os.filter((o) => verPubs.has(`${o}|${u}`)).flatMap((o) => pubsDe.get(o) ?? []).filter((p) => p.criadaEm > corte),
      prazos: prazosDe.get(u) ?? [],
      compromissos: compromissosDe.get(u) ?? [],
      aConfirmar: os.reduce((s, o) => s + (aConfirmarDe.get(o) ?? 0), 0),
      autoRevisar: os.reduce((s, o) => s + (autoRevisarDe.get(o) ?? 0), 0),
      escritorios: Object.fromEntries(os.filter((o) => nomeDe[o]).map((o) => [o, nomeDe[o]])),
    });
    if (r.vazio) continue;
    prontos.push({ u, email: perfil.get(u)!.email!, msg: emailResumoManha(r.dados) });
  }
  if (!prontos.length) return { emails: 0, candidatos: recebe.length };

  const reservados = new Set<string>();
  for (const part of chunks(prontos.map((p) => ({ user_id: p.u, sent_on: c.hoje })), 500)) {
    const { data, error } = await sb.from("resumo_email_envios")
      .upsert(part, { onConflict: "user_id,sent_on", ignoreDuplicates: true }).select("user_id");
    if (error) return { emails: 0, erro: `resumo_email_envios: ${error.message.slice(0, 100)}` };
    for (const r of (data ?? []) as { user_id: string }[]) reservados.add(r.user_id);
  }

  // 8) Envia (poucos por vez); falha de rede/servidor desfaz a reserva para a próxima rodada
  let emails = 0;
  for (const grupo of chunks(prontos.filter((p) => reservados.has(p.u)), 5)) {
    await Promise.all(grupo.map(async (p) => {
      const r = await enviarEmail({ to: p.email, ...p.msg, tag: "resumo-manha", idempotencyKey: idempotenciaResumo(p.u, c.hoje) });
      if (r.enviado) { emails++; return; }
      if (r.motivo === "erro" || r.motivo === "timeout") {
        try { await sb.from("resumo_email_envios").delete().match({ user_id: p.u, sent_on: c.hoje }); } catch { /* melhor esforço */ }
      }
    }));
  }
  if (c.manual || c.hora === 11) { try { await sb.rpc("resumo_email_envios_cleanup"); } catch { /* limpeza opcional */ } }
  return { emails, candidatos: recebe.length };
}
