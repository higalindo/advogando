import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/server";
import { comAlertaDeFalha } from "@/lib/alerta-plataforma";
import { hojeBR } from "@/lib/sync";
import { sendPush } from "@/lib/push";
import { enviarEmail, emailConfigurado } from "@/lib/email";
import { emailAvisoEquipe } from "@/lib/email-templates";
import { APP_URL } from "@/lib/site";
import {
  canaisDoAviso, destinatariosParado, diasParado, estaParado, linkParados, mensagemParados, processoParadoConfig,
  segundaDaSemana, somarDias, type ItemParado, type ProcessoParadoCfg,
} from "@/lib/controle-avisos";

export const runtime = "nodejs";
export const preferredRegion = "gru1";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Aviso semanal de processo parado (feature 4.1). Agenda (vercel.json, UTC): "0 11 * * 1" = segunda, 8h de Brasília.
 *
 *  - Limite por escritório em Escritório › Preferências (offices.settings.processo_parado: 30, 60, 90 ou 180 dias;
 *    padrão 60, ligado). Parado = sem publicação, sem andamento do DataJud e cadastrado há mais que o limite.
 *  - Não entram: arquivado, fase Encerrado e os silenciados na ficha do processo (processes.parado_silenciado_ate).
 *  - Quem recebe: o responsável do processo; sem responsável (ou fora da equipe), os sócios.
 *  - Um aviso por pessoa, escritório e semana (processo_parado_avisos). Sino sempre; push e e-mail conforme
 *    profiles.prefs (aviso_parado_push / aviso_parado_email). E-mail só com RESEND_API_KEY.
 *  - O link abre Processos já filtrada (ativos, parados há N dias ou mais, do mais antigo para o mais recente).
 * Sem a migração 20261215000300_1 responde { pendente } e não avisa ninguém.
 */

type OfficeRow = { status: string; trial_ends_at: string | null; settings?: unknown; name?: string | null };
type MemberRow = { office_id: string; user_id: string; role: string; offices: OfficeRow | null };
type Candidato = {
  id: string; office_id: string; responsible_id: string | null; numero: string; numero_mask: string | null; nome_curto: string | null;
  status: string | null; etapa: string | null; created_at: string | null; ultima_pub: string | null; ultima_mov: string | null; silenciado_ate: string | null;
};

const PAGE = 1000;
const MAX_ITENS_EMAIL = 20;
const chunks = <T,>(arr: T[], n: number) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

function temAcesso(o: OfficeRow | null, now: number) {
  if (!o) return false;
  return o.status === "active" || o.status === "past_due" || (o.status === "trialing" && !!o.trial_ends_at && Date.parse(o.trial_ends_at) > now);
}

async function executar(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await rodar());
}

async function rodar() {
  const sb = createAdminClient();
  const hoje = hojeBR();
  const semana = segundaDaSemana(hoje);
  const now = Date.now();

  // 1) Equipes e configuração dos escritórios com acesso
  const membros: MemberRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from("office_members").select("office_id, user_id, role, offices!inner(status, trial_ends_at, settings, name)")
      .order("office_id").order("user_id").range(from, from + PAGE - 1);
    if (error) throw new Error(`office_members: ${error.message}`);
    const rows = (data ?? []) as unknown as MemberRow[];
    membros.push(...rows);
    if (rows.length < PAGE) break;
  }
  const cfgDe = new Map<string, ProcessoParadoCfg>();
  const nomeDe = new Map<string, string>();
  const equipe = new Map<string, { all: Set<string>; socios: string[] }>();
  for (const m of membros) {
    if (!temAcesso(m.offices, now)) continue;
    if (!cfgDe.has(m.office_id)) {
      cfgDe.set(m.office_id, processoParadoConfig(m.offices?.settings));
      if (m.offices?.name) nomeDe.set(m.office_id, m.offices.name);
    }
    if (!cfgDe.get(m.office_id)!.ativo) continue;
    const t = equipe.get(m.office_id) ?? { all: new Set<string>(), socios: [] };
    t.all.add(m.user_id);
    if (m.role === "owner" || m.role === "admin") t.socios.push(m.user_id);
    equipe.set(m.office_id, t);
  }
  if (!equipe.size) return { hoje, semana, escritorios: 0, avisos: 0 };

  // 2) Candidatos (sem atividade desde o menor limite em uso); o limite de cada escritório vem depois
  const menor = Math.min(...[...equipe.keys()].map((o) => cfgDe.get(o)!.dias));
  const corte = somarDias(hoje, -menor);
  const candidatos: Candidato[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.rpc("processos_parados_candidatos", { p_corte: corte }).range(from, from + PAGE - 1);
    if (error) return { hoje, semana, pendente: "migração 20261215000300_1 (processos_parados_candidatos)", erro: error.message.slice(0, 120) };
    const rows = (data ?? []) as Candidato[];
    candidatos.push(...rows);
    if (rows.length < PAGE) break;
  }

  // 3) Parados por pessoa e escritório
  type Grupo = { userId: string; officeId: string; itens: (ItemParado & { responsavel: string | null })[] };
  const grupos = new Map<string, Grupo>();
  let parados = 0;
  for (const p of candidatos) {
    const t = equipe.get(p.office_id);
    const cfg = cfgDe.get(p.office_id);
    if (!t || !cfg) continue;
    const entrada = {
      status: p.status, etapa: p.etapa, ultimaPublicacao: p.ultima_pub, ultimaMovimentacao: p.ultima_mov,
      criadoEm: p.created_at, silenciadoAte: p.silenciado_ate,
    };
    if (!estaParado(entrada, hoje, cfg.dias)) continue;
    parados++;
    const item = { id: p.id, processo: p.numero_mask || p.numero, nome: p.nome_curto?.trim() || null, dias: diasParado(entrada, hoje) ?? cfg.dias, responsavel: p.responsible_id };
    for (const u of destinatariosParado(p.responsible_id, t.all, t.socios)) {
      const k = `${u}|${p.office_id}`;
      const g = grupos.get(k) ?? { userId: u, officeId: p.office_id, itens: [] };
      g.itens.push(item);
      grupos.set(k, g);
    }
  }
  if (!grupos.size) return { hoje, semana, escritorios: equipe.size, candidatos: candidatos.length, parados, avisos: 0 };

  // 4) Perfis (bloqueio, preferências, e-mail)
  const ids = [...new Set([...grupos.values()].map((g) => g.userId))];
  const perfil = new Map<string, { blocked: boolean; prefs: unknown; email: string | null; nome: string | null }>();
  for (const part of chunks(ids, 200)) {
    let r: { data: unknown[] | null; error: { message: string } | null } = await sb.from("profiles").select("id, is_blocked, prefs, email, full_name").in("id", part);
    if (r.error) r = await sb.from("profiles").select("id, is_blocked, email, full_name").in("id", part);
    if (r.error) throw new Error(`profiles: ${r.error.message}`);
    for (const p of (r.data ?? []) as { id: string; is_blocked: boolean | null; prefs?: unknown; email: string | null; full_name: string | null }[]) {
      perfil.set(p.id, { blocked: !!p.is_blocked, prefs: p.prefs ?? null, email: p.email, nome: p.full_name });
    }
  }
  const prontos = [...grupos.values()].filter((g) => perfil.has(g.userId) && !perfil.get(g.userId)!.blocked);

  // 5) Reserva da semana (idempotente)
  const reservados = new Set<string>();
  for (const part of chunks(prontos.map((g) => ({ user_id: g.userId, office_id: g.officeId, semana, processos: g.itens.length })), 500)) {
    const { data, error } = await sb.from("processo_parado_avisos")
      .upsert(part, { onConflict: "user_id,office_id,semana", ignoreDuplicates: true }).select("user_id, office_id");
    if (error) return { hoje, semana, pendente: "migração 20261215000300_1 (processo_parado_avisos)", erro: error.message.slice(0, 120) };
    for (const r of (data ?? []) as { user_id: string; office_id: string }[]) reservados.add(`${r.user_id}|${r.office_id}`);
  }
  const novos = prontos.filter((g) => reservados.has(`${g.userId}|${g.officeId}`));
  if (!novos.length) return { hoje, semana, escritorios: equipe.size, candidatos: candidatos.length, parados, avisos: 0 };

  // 6) Sino (se não gravar, desfaz a reserva)
  const comEmail = emailConfigurado();
  const msgs = novos.map((g) => {
    const limite = cfgDe.get(g.officeId)!.dias;
    // "resp=eu" só quando todos os processos da lista são da própria pessoa (os sócios recebem os sem responsável)
    const meus = g.itens.every((i) => i.responsavel === g.userId);
    return { g, limite, meus, m: mensagemParados(g.itens, limite, meus) };
  });
  const notas = msgs.map(({ g, m }) => ({ user_id: g.userId, office_id: g.officeId, title: m.title, body: m.body, link: m.link, kind: "escritorio" }));
  for (const part of chunks(notas, 500)) {
    let { error } = await sb.from("notifications").insert(part);
    if (error) ({ error } = await sb.from("notifications").insert(part.map(({ kind: _k, ...r }) => r)));
    if (error) {
      for (const g of novos) {
        try { await sb.from("processo_parado_avisos").delete().match({ user_id: g.userId, office_id: g.officeId, semana }); } catch { /* melhor esforço */ }
      }
      throw new Error(`notifications: ${error.message.slice(0, 120)}`);
    }
  }

  // 7) Push e e-mail
  let emails = 0;
  const app = APP_URL.replace(/\/$/, "");
  for (const grupo of chunks(msgs, 10)) {
    await Promise.all(grupo.map(async ({ g, m, limite, meus }) => {
      const pf = perfil.get(g.userId)!;
      const canais = canaisDoAviso("parado", { prefs: pf.prefs, bloqueado: pf.blocked, email: pf.email, emailConfigurado: comEmail });
      if (canais.push) {
        await sendPush([g.userId], { title: m.title, body: m.body, url: m.link, tag: `parados:${g.officeId}:${semana}` }, { ttl: 24 * 3600, urgency: "normal" });
      }
      if (canais.email && pf.email) {
        const lista = [...g.itens].sort((a, b) => b.dias - a.dias);
        const msg = emailAvisoEquipe({
          assunto: m.title,
          nome: pf.nome,
          escritorio: nomeDe.get(g.officeId) ?? null,
          intro: meus
            ? `Estes processos sob sua responsabilidade estão há mais de ${limite} dias sem movimentação nem publicação:`
            : `Estes processos estão há mais de ${limite} dias sem movimentação nem publicação (inclui os que não têm responsável):`,
          itens: lista.slice(0, MAX_ITENS_EMAIL).map((i) => ({
            titulo: i.nome ? `${i.processo} · ${i.nome}` : i.processo,
            detalhe: `Parado há ${i.dias} dias`,
            link: `${app}/app/processos/${i.id}`,
          })),
          resto: Math.max(0, lista.length - MAX_ITENS_EMAIL),
          nota: "O DataJud pode atrasar alguns dias. Se o processo está aguardando julgamento, silencie o aviso na ficha dele.",
          botao: { href: `${app}${linkParados(limite, meus)}`, rotulo: "Ver a lista em Processos" },
          appUrl: app,
          motivo: "Você recebe este aviso porque é responsável por processos no escritório (ou sócio, para os sem responsável).",
        });
        const r = await enviarEmail({ to: pf.email, ...msg, tag: "processos-parados", idempotencyKey: `processos-parados/${g.userId}/${g.officeId}/${semana}` });
        if (r.enviado) emails++;
      }
    }));
  }
  try { await sb.rpc("controle_avisos_cleanup"); } catch { /* limpeza opcional */ }
  return { hoje, semana, escritorios: equipe.size, candidatos: candidatos.length, parados, avisos: notas.length, emails };
}

/** Exceção não tratada: responde 500 e avisa os admins da plataforma. */
export const GET = comAlertaDeFalha("parados", executar);
