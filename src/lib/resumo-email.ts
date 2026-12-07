import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { DadosResumoEmail, SecaoResumoEmail } from "./email-templates.ts";
import { defaultFunctionKey, funcaoPadrao, resolvePerms, type MemberRole } from "./permissions.ts";
import { fraseAutoRevisar, LINK_AUTO_REVISAR } from "./lembretes.ts";

/**
 * Regras puras do resumo da manhã por E-MAIL (sem banco): quem recebe, montagem do conteúdo e o link assinado de
 * "deixar de receber". Usado pelo cron /api/cron/lembretes (resumo-email.ts), pela tela Avisos › Preferências e pela
 * rota /api/resumo-email/sair. Testado em tests/resumo-email.test.ts.
 *
 * Quem recebe (preferência em profiles.prefs.resumo_email):
 *  - true  → recebe (escolheu receber por e-mail, com ou sem push);
 *  - false → não recebe;
 *  - sem a chave → recebe só quem NÃO tem push ativo (nenhuma push_subscription válida) e está com o resumo da
 *    manhã ligado (profiles.digest_enabled e reminders_enabled).
 * Conta bloqueada ou sem e-mail nunca recebe. Liga de verdade só com RESEND_API_KEY e EMAIL_RESUMO_ATIVO=1.
 */

/** O envio por e-mail está ligado neste ambiente? (o recurso fica pronto e desligado até o Resend entrar) */
export function resumoEmailAtivo(env: { EMAIL_RESUMO_ATIVO?: string; RESEND_API_KEY?: string }): boolean {
  return env.EMAIL_RESUMO_ATIVO?.trim() === "1" && !!env.RESEND_API_KEY?.trim();
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** profiles.prefs.resumo_email: true/false gravado pela pessoa, ou null (nunca escolheu). */
export function prefResumoEmail(prefs: unknown): boolean | null {
  const v = obj(prefs).resumo_email;
  return typeof v === "boolean" ? v : null;
}

/** Valor que a tela mostra no interruptor: a escolha da pessoa, ou o padrão (ligado para quem não tem push). */
export const resumoEmailEfetivo = (pref: boolean | null, temPush: boolean) => pref ?? !temPush;

export function recebeResumoEmail(p: {
  pref: boolean | null; temPush: boolean; resumoLigado: boolean; bloqueado: boolean; email: string | null | undefined;
}): boolean {
  if (p.bloqueado || !p.email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p.email.trim())) return false;
  if (p.pref !== null) return p.pref;
  return !p.temPush && p.resumoLigado;
}

/* ---------- Conteúdo ---------- */

export type PubResumo = {
  id: string; officeId: string; criadaEm: string; processo: string | null; tribunal: string | null;
  titulo: string | null; resumo: string | null; tipo: string | null;
};
export type PrazoResumo = { id: string; officeId: string; titulo: string; dataFim: string; processo: string | null; publicationId: string | null };
export type CompromissoResumo = { id: string; officeId: string; titulo: string; tipo: string; inicio: string; diaInteiro: boolean; local?: string | null };

export type EntradaResumo = {
  nome?: string | null;
  /** AAAA-MM-DD (Brasília) */
  hoje: string;
  appUrl: string;
  linkSair: string;
  /** Publicações já filtradas pelo "desde o último resumo". */
  publicacoes: PubResumo[];
  /** Prazos confirmados em aberto da pessoa (qualquer data: a função separa hoje, amanhã e a semana). */
  prazos: PrazoResumo[];
  /** Compromissos da pessoa (a função fica com os de hoje). */
  compromissos: CompromissoResumo[];
  /** Prazos sugeridos a confirmar, somados nos escritórios da pessoa. */
  aConfirmar: number;
  /**
   * Prazos agendados automaticamente ainda não revisados (confirmado + auto_agendado + revisado_em nulo), somados
   * nos escritórios da pessoa. Sem a coluna (migração pendente) o cron manda 0.
   */
  autoRevisar?: number;
  /** Nome dos escritórios (só aparece quando a pessoa tem mais de um). */
  escritorios?: Record<string, string>;
};

export const MAX_ITENS_SECAO = 10;
const TIPO_EVENTO: Record<string, string> = {
  audiencia: "Audiência", reuniao: "Reunião", pericia: "Perícia", atendimento: "Atendimento", diligencia: "Diligência", outro: "Compromisso",
};

export const addDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const curto = (s: string, max: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const diaBRT = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
function horaBRT(ts: string) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ts)).split(":");
  return `${Number(h)}h${m === "00" ? "" : m}`;
}
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "sexta-feira, 6 de dezembro" */
export function dataPorExtenso(hoje: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${hoje}T12:00:00Z`));
}

/** Prazos de hoje, de amanhã e do resto da semana (até 6 dias à frente). Vencidos e mais distantes ficam de fora. */
export function separarPrazos(prazos: PrazoResumo[], hoje: string) {
  const amanha = addDias(hoje, 1), fim = addDias(hoje, 6);
  const ord = (a: PrazoResumo, b: PrazoResumo) => a.dataFim.localeCompare(b.dataFim) || a.titulo.localeCompare(b.titulo);
  const unicos = [...new Map(prazos.map((p) => [p.id, p])).values()];
  return {
    hoje: unicos.filter((p) => p.dataFim === hoje).sort(ord),
    amanha: unicos.filter((p) => p.dataFim === amanha).sort(ord),
    semana: unicos.filter((p) => p.dataFim > amanha && p.dataFim <= fim).sort(ord),
  };
}

export type ResumoMontado = { vazio: boolean; dados: DadosResumoEmail; contagem: { hoje: number; amanha: number; semana: number; compromissos: number; publicacoes: number } };

/** Monta as seções do e-mail. `vazio` = nada a contar (não envia). */
export function montarResumo(e: EntradaResumo): ResumoMontado {
  const app = e.appUrl.replace(/\/$/, "");
  const variosEscritorios = !!e.escritorios && Object.keys(e.escritorios).length > 1;
  const escritorio = (officeId: string) => (variosEscritorios && e.escritorios?.[officeId] ? curto(e.escritorios[officeId], 40) : null);
  const juntar = (...partes: (string | null | undefined | false)[]) => partes.filter(Boolean).join(" · ") || null;
  const pz = separarPrazos(e.prazos, e.hoje);
  const linkPrazo = (p: PrazoResumo) => `${app}${p.publicationId ? `/app/publicacoes/${p.publicationId}` : `/app/board?tab=prazos&card=d.${p.id}`}`;
  const itemPrazo = (p: PrazoResumo, comData: boolean) => ({
    titulo: curto(p.titulo, 90),
    detalhe: juntar(comData && `Vence ${ddmm(p.dataFim)}`, p.processo && `Processo ${p.processo}`, escritorio(p.officeId)),
    link: linkPrazo(p),
  });
  const cortar = <T,>(xs: T[]) => ({ itens: xs.slice(0, MAX_ITENS_SECAO), resto: Math.max(0, xs.length - MAX_ITENS_SECAO) });

  const evHoje = [...new Map(e.compromissos.filter((c) => diaBRT(c.inicio) === e.hoje).map((c) => [c.id, c])).values()]
    .sort((a, b) => (a.diaInteiro === b.diaInteiro ? a.inicio.localeCompare(b.inicio) : a.diaInteiro ? -1 : 1));
  const pubs = [...new Map(e.publicacoes.map((p) => [p.id, p])).values()].sort((a, b) => b.criadaEm.localeCompare(a.criadaEm));

  const secoes: SecaoResumoEmail[] = [];
  const add = (titulo: string, todos: { titulo: string; detalhe?: string | null; link: string }[], destaque = false) => {
    if (!todos.length) return;
    const { itens, resto } = cortar(todos);
    secoes.push({ titulo, itens, resto, destaque });
  };
  add(`Vencem hoje (${pz.hoje.length})`, pz.hoje.map((p) => itemPrazo(p, false)), true);
  add(`Vencem amanhã (${pz.amanha.length})`, pz.amanha.map((p) => itemPrazo(p, false)));
  add(`Ainda nesta semana (${pz.semana.length})`, pz.semana.map((p) => itemPrazo(p, true)));
  add(`Compromissos de hoje (${evHoje.length})`, evHoje.map((c) => ({
    titulo: `${c.diaInteiro ? "Dia inteiro" : horaBRT(c.inicio)} · ${TIPO_EVENTO[c.tipo] ?? "Compromisso"}: ${curto(c.titulo, 80)}`,
    detalhe: juntar(c.local?.trim() && `Local: ${curto(c.local, 90)}`, escritorio(c.officeId)),
    link: `${app}/app/agenda?abrir=${encodeURIComponent(`evento:${c.id}`)}`,
  })));
  add(`Publicações novas (${pubs.length})`, pubs.map((p) => ({
    titulo: curto(juntar(p.processo ?? "Processo sem número", p.tribunal, escritorio(p.officeId)) ?? "", 120),
    // Resumo da IA quando houver; senão o título da IA ou o tipo da comunicação.
    detalhe: p.resumo?.trim() ? curto(p.resumo, 320) : p.titulo?.trim() ? curto(p.titulo, 160) : p.tipo?.trim() ? curto(p.tipo, 80) : null,
    link: `${app}/app/publicacoes/${p.id}`,
  })));
  // Agendados sozinhos pela leitura: já estão na Agenda e nos lembretes, mas alguém precisa Manter ou Descartar no Hoje.
  const frAuto = fraseAutoRevisar(e.autoRevisar ?? 0);
  if (frAuto) {
    secoes.push({ titulo: "Agendados automaticamente", resto: 0, itens: [{
      titulo: frAuto, detalhe: "Já estão na Agenda e com lembretes. Mantenha ou descarte na tela Hoje.", link: `${app}${LINK_AUTO_REVISAR}`,
    }] });
  }

  const contagem = { hoje: pz.hoje.length, amanha: pz.amanha.length, semana: pz.semana.length, compromissos: evHoje.length, publicacoes: pubs.length };
  const partes: string[] = [];
  if (contagem.hoje) partes.push(`${plural(contagem.hoje, "prazo vence", "prazos vencem")} hoje`);
  if (contagem.compromissos) partes.push(plural(contagem.compromissos, "compromisso", "compromissos"));
  if (contagem.publicacoes) partes.push(plural(contagem.publicacoes, "publicação nova", "publicações novas"));
  if (!partes.length && (contagem.amanha || contagem.semana)) partes.push(`${plural(contagem.amanha + contagem.semana, "prazo", "prazos")} nos próximos dias`);
  const assunto = partes.length ? `Resumo da manhã: ${partes.join(", ")}` : "Seu resumo da manhã";
  const aConfirmar = Math.max(0, Math.floor(e.aConfirmar || 0));
  const vazio = !secoes.length && !aConfirmar;

  return {
    vazio,
    contagem,
    dados: {
      assunto, nome: e.nome ?? null, dataExtenso: dataPorExtenso(e.hoje), appUrl: app, linkSair: e.linkSair,
      secoes, aConfirmar,
    },
  };
}

/* ---------- "Deixar de receber" (link assinado, sem login) ---------- */

const chave = (segredo: string) => createHash("sha256").update(`advogando:resumo-email:v1:${segredo}`).digest();

/** Token do link de saída: HMAC do id da pessoa (não expira: o link de um e-mail antigo continua valendo). */
export function assinarSaida(userId: string, segredo: string): string {
  return createHmac("sha256", chave(segredo)).update(`sair:${userId}`).digest("base64url").slice(0, 32);
}

export function conferirSaida(userId: unknown, token: unknown, segredo: string): boolean {
  if (typeof userId !== "string" || typeof token !== "string" || !segredo) return false;
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^[A-Za-z0-9_-]{32}$/.test(token)) return false;
  const a = Buffer.from(assinarSaida(userId, segredo)), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const linkSaida = (appUrl: string, userId: string, segredo: string) =>
  `${appUrl.replace(/\/$/, "")}/api/resumo-email/sair?u=${encodeURIComponent(userId)}&t=${assinarSaida(userId, segredo)}`;

/** Chave de idempotência do Resend: 1 e-mail por pessoa por dia, mesmo se o cron rodar de novo. */
export const idempotenciaResumo = (userId: string, hoje: string) => `resumo-manha/${userId}/${hoje}`;

/** "Desde o último resumo": a data do último envio (até 7 dias atrás); sem envio anterior, as últimas 24 horas. */
export function desdeUltimo(ultimoEnvio: string | null | undefined, agoraMs: number): string {
  const min = agoraMs - 7 * 86_400_000;
  const t = ultimoEnvio ? Date.parse(ultimoEnvio) : NaN;
  if (Number.isFinite(t) && t < agoraMs) return new Date(Math.max(t, min)).toISOString();
  return new Date(agoraMs - 86_400_000).toISOString();
}

/**
 * Segredo do link de saída: RESUMO_EMAIL_SEGREDO, ou a chave de serviço do Supabase (só existe no servidor).
 * Trocar o segredo invalida os links de e-mails já enviados (a pessoa ainda desliga pela tela Avisos).
 */
export const segredoResumoEmail = (env: { RESUMO_EMAIL_SEGREDO?: string; SUPABASE_SERVICE_ROLE_KEY?: string }) =>
  env.RESUMO_EMAIL_SEGREDO?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";

/**
 * A pessoa pode ver publicações (pub.ver) neste escritório? Mesma resolução de permsFor (src/lib/permissions.ts),
 * com os dados já carregados pelo cron. Titular e sócio sempre podem. Sem vínculo conhecido, não pode: o e-mail
 * não pode mostrar o que a função da pessoa esconde no app.
 */
export function podeVerPublicacoes(m: {
  role: string | null | undefined;
  functionKey?: string | null;
  /** perms da função personalizada do escritório (office_roles), se existir */
  funcaoPersonalizada?: readonly string[] | null;
  excecoes?: { perm: string; allowed: boolean }[] | null;
}): boolean {
  if (!m.role) return false;
  const role = (m.role === "owner" || m.role === "admin" ? m.role : "member") as MemberRole;
  const key = m.functionKey || defaultFunctionKey(role);
  const functionPerms = m.funcaoPersonalizada ?? funcaoPadrao(key)?.perms ?? funcaoPadrao(defaultFunctionKey(role))!.perms;
  try {
    return resolvePerms({ role, functionPerms, exceptions: m.excecoes ?? [] }).has("pub.ver");
  } catch {
    return false;
  }
}
