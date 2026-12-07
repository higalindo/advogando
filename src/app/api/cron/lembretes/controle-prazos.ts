import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPush } from "@/lib/push";
import { enviarEmail, emailConfigurado } from "@/lib/email";
import { emailAvisoEquipe } from "@/lib/email-templates";
import { APP_URL } from "@/lib/site";
import {
  avisoControle, canaisDoAviso, controlePrazosConfig, destinatariosControle, mensagemControle, referenciaDoAviso,
  type AvisoControle, type ControlePrazos, type ItemControle,
} from "@/lib/controle-avisos";

/**
 * Controle de prazos (feature 1.2), chamado pelo cron de lembretes (route.ts) em toda rodada de hora cheia.
 * Regras puras em src/lib/controle-avisos.ts; configuração em Escritório › Preferências (offices.settings.controle_prazos).
 *
 *  - Prazo confirmado e sem baixa com o fatal HOJE: a partir do horário do escritório (padrão 14h), as pessoas do
 *    controle (padrão: sócios) recebem a lista dos fatais do dia. Uma vez por prazo, pessoa e dia.
 *  - Prazo VENCIDO sem baixa (1 a 5 dias): a partir das 7h, uma vez por prazo e pessoa.
 *  - Quem já recebe o lembrete do próprio prazo (o responsável) fica de fora.
 *  - Sino sempre; push e e-mail conforme profiles.prefs (aviso_controle_push / aviso_controle_email).
 *    E-mail só com RESEND_API_KEY (sem ela, nada sai e nada quebra).
 *  - Push e sino sem o título do prazo nem o texto da publicação: só número do processo, data e responsável.
 *  - Idempotência em deadline_controle_avisos (migração 20261215000300_1). Sem a tabela, não avisa.
 * Nunca lança: o route.ts chama dentro de try/catch e só registra o resultado.
 */

type Equipe = Map<string, { all: Set<string>; socios: string[] }>;
type PrefsPessoa = { blocked: boolean; raw: unknown } | undefined;
type PrazoLinha = {
  id: string; office_id: string; data_fim: string | null; assigned_to: string | null; publication_id: string | null;
  processes: { numero_mask: string | null } | null;
};

export type ContextoControle<D extends PrazoLinha> = {
  hoje: string; hora: number;
  /** Rodada manual (?slot=manha|tarde): ignora o horário. null nas rodadas do vercel.json. */
  manual: "manha" | "tarde" | null;
  team: Equipe;
  prefs: (u: string) => PrefsPessoa;
  deadlines: D[];
  /** Quem já recebe o lembrete do próprio prazo (mesma regra do route.ts). */
  recipientsOf: (d: D) => string[];
};

const CHUNK = 200;
const chunks = <T,>(arr: T[], n: number) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

export async function avisarControlePrazos<D extends PrazoLinha>(
  sb: SupabaseClient, c: ContextoControle<D>,
): Promise<{ avisos: number; emails: number; erro?: string }> {
  // 1) Prazos que entram nesta rodada (sem consultar nada se não houver candidato)
  const candidatos = c.deadlines.filter((d) => d.data_fim && d.data_fim <= c.hoje && c.team.has(d.office_id));
  if (!candidatos.length) return { avisos: 0, emails: 0 };

  const officeIds = [...new Set(candidatos.map((d) => d.office_id))];
  const cfgDe = new Map<string, ControlePrazos>();
  for (const ids of chunks(officeIds, CHUNK)) {
    const { data, error } = await sb.from("offices").select("id, settings").in("id", ids);
    if (error) return { avisos: 0, emails: 0, erro: `offices: ${error.message.slice(0, 100)}` };
    for (const o of (data ?? []) as { id: string; settings: unknown }[]) cfgDe.set(o.id, controlePrazosConfig(o.settings));
  }

  type Desejo = { userId: string; officeId: string; d: D; kind: AvisoControle; ref: string };
  const desejos: Desejo[] = [];
  for (const d of candidatos) {
    const cfg = cfgDe.get(d.office_id);
    if (!cfg) continue;
    const kind = avisoControle(d.data_fim, c.hoje, c.hora, cfg, c.manual);
    if (!kind) continue;
    const t = c.team.get(d.office_id)!;
    const para = destinatariosControle({ cfg, equipe: t.all, socios: t.socios, jaRecebem: c.recipientsOf(d) })
      .filter((u) => !c.prefs(u)?.blocked);
    for (const u of para) desejos.push({ userId: u, officeId: d.office_id, d, kind, ref: referenciaDoAviso(kind, d.data_fim!, c.hoje) });
  }
  if (!desejos.length) return { avisos: 0, emails: 0 };

  // 2) Reserva (idempotente): só segue o que ainda não tinha sido avisado
  const reservados = new Set<string>();
  const chave = (dl: string, u: string, k: string, r: string) => `${dl}|${u}|${k}|${r}`;
  const linhas = [...new Map(desejos.map((w) => [chave(w.d.id, w.userId, w.kind, w.ref),
    { deadline_id: w.d.id, user_id: w.userId, office_id: w.officeId, kind: w.kind, ref_date: w.ref }])).values()];
  for (const part of chunks(linhas, 500)) {
    const { data, error } = await sb.from("deadline_controle_avisos")
      .upsert(part, { onConflict: "deadline_id,user_id,kind,ref_date", ignoreDuplicates: true })
      .select("deadline_id, user_id, kind, ref_date");
    // Sem a tabela (migração pendente): não avisa, para não repetir a cada hora.
    if (error) return { avisos: 0, emails: 0, erro: `deadline_controle_avisos: ${error.message.slice(0, 100)}` };
    for (const r of (data ?? []) as { deadline_id: string; user_id: string; kind: string; ref_date: string }[]) {
      reservados.add(chave(r.deadline_id, r.user_id, r.kind, String(r.ref_date).slice(0, 10)));
    }
  }
  const novos = desejos.filter((w) => reservados.has(chave(w.d.id, w.userId, w.kind, w.ref)));
  if (!novos.length) return { avisos: 0, emails: 0 };

  // 3) Nomes curtos dos responsáveis, e-mail e nome de quem recebe
  const ids = [...new Set([...novos.map((w) => w.userId), ...novos.map((w) => w.d.assigned_to).filter((x): x is string => !!x)])];
  const perfil = new Map<string, { nome: string | null; email: string | null }>();
  for (const part of chunks(ids, CHUNK)) {
    const { data } = await sb.from("profiles").select("id, full_name, email").in("id", part);
    for (const p of (data ?? []) as { id: string; full_name: string | null; email: string | null }[]) perfil.set(p.id, { nome: p.full_name, email: p.email });
  }
  const curto = (u: string | null) => {
    if (!u) return null;
    const p = perfil.get(u);
    return p?.nome?.trim().split(/\s+/)[0] || p?.email?.split("@")[0] || "alguém da equipe";
  };
  const nomeEscritorio = new Map<string, string>();
  for (const part of chunks(officeIds, CHUNK)) {
    const { data } = await sb.from("offices").select("id, name").in("id", part);
    for (const o of (data ?? []) as { id: string; name: string | null }[]) if (o.name) nomeEscritorio.set(o.id, o.name);
  }

  // 4) Agrupa por pessoa e escritório: um aviso por rodada
  const porPessoa = new Map<string, { userId: string; officeId: string; itens: ItemControle[] }>();
  for (const w of novos) {
    const k = `${w.userId}|${w.officeId}`;
    const b = porPessoa.get(k) ?? { userId: w.userId, officeId: w.officeId, itens: [] };
    if (!b.itens.some((i) => i.id === w.d.id)) {
      b.itens.push({
        id: w.d.id, kind: w.kind, dataFim: w.d.data_fim!, processo: w.d.processes?.numero_mask ?? null,
        responsavel: curto(w.d.assigned_to), publicationId: w.d.publication_id,
      });
    }
    porPessoa.set(k, b);
  }

  const comEmail = emailConfigurado();
  const notas: { user_id: string; office_id: string; title: string; body: string; link: string; kind: string }[] = [];
  const envios: { userId: string; officeId: string; m: ReturnType<typeof mensagemControle>; push: boolean; email: string | null; itens: ItemControle[] }[] = [];
  for (const b of porPessoa.values()) {
    const m = mensagemControle(b.itens, c.hoje);
    const canais = canaisDoAviso("controle", { prefs: c.prefs(b.userId)?.raw, bloqueado: !!c.prefs(b.userId)?.blocked, email: perfil.get(b.userId)?.email, emailConfigurado: comEmail });
    if (!canais.sino) continue;
    notas.push({ user_id: b.userId, office_id: b.officeId, title: m.title, body: m.body, link: m.link, kind: "prazo" });
    envios.push({ userId: b.userId, officeId: b.officeId, m, push: canais.push, email: canais.email ? perfil.get(b.userId)!.email : null, itens: b.itens });
  }

  // 5) Sino (se não gravar, desfaz a reserva para a próxima rodada tentar de novo)
  for (const part of chunks(notas, 500)) {
    let { error } = await sb.from("notifications").insert(part);
    if (error) ({ error } = await sb.from("notifications").insert(part.map(({ kind: _k, ...r }) => r)));
    if (error) {
      for (const w of novos) {
        try { await sb.from("deadline_controle_avisos").delete().match({ deadline_id: w.d.id, user_id: w.userId, kind: w.kind, ref_date: w.ref }); } catch { /* melhor esforço */ }
      }
      return { avisos: 0, emails: 0, erro: `notifications: ${error.message.slice(0, 100)}` };
    }
  }

  // 6) Push e e-mail (poucos por vez; falha de um não afeta os outros)
  let emails = 0;
  for (const grupo of chunks(envios, 10)) {
    await Promise.all(grupo.map(async (e) => {
      if (e.push) {
        await sendPush([e.userId], { title: e.m.title, body: e.m.body, url: e.m.link, tag: `controle:${e.officeId}:${c.hoje}` },
          { ttl: 6 * 3600, urgency: "high" });
      }
      if (e.email) {
        const app = APP_URL.replace(/\/$/, "");
        const msg = emailAvisoEquipe({
          assunto: e.m.title,
          nome: perfil.get(e.userId)?.nome ?? null,
          escritorio: nomeEscritorio.get(e.officeId) ?? null,
          intro: "Você está no controle de prazos do escritório. Estes prazos seguem sem baixa no sistema:",
          itens: e.itens.map((i) => ({
            titulo: `${i.processo ?? "Prazo sem processo"}: ${i.kind === "vencido" ? `venceu em ${i.dataFim.slice(8, 10)}/${i.dataFim.slice(5, 7)}` : "vence hoje"}`,
            detalhe: `Responsável: ${i.responsavel ?? "ninguém definido"}`,
            link: `${app}${i.publicationId ? `/app/publicacoes/${i.publicationId}` : `/app/agenda?visao=dia&d=${i.dataFim}&tipo=prazo`}`,
          })),
          botao: { href: `${app}${e.m.link}`, rotulo: "Abrir os prazos" },
          appUrl: app,
          motivo: "Você recebe este aviso porque está no controle de prazos do escritório (Escritório › Preferências).",
        });
        const ids = e.itens.map((i) => i.id).sort().join(",").slice(0, 120);
        const r = await enviarEmail({ to: e.email, ...msg, tag: "controle-prazos", idempotencyKey: `controle-prazos/${e.userId}/${c.hoje}/${ids}` });
        if (r.enviado) emails++;
      }
    }));
  }
  if (c.hora === 20) { try { await sb.rpc("controle_avisos_cleanup"); } catch { /* limpeza opcional */ } }
  return { avisos: notas.length, emails };
}
