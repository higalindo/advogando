/**
 * Visão rápida em gaveta (item 33). Abre por `?abrir=<tipo>:<id>` no Hoje e na Agenda.
 *   prazo:<deadline id>  · evento:<event id>  · pub:<publication id>
 * Navegação "N de M" pela lista da página (`lista`), Esc fecha, j/k (ou setas) passam de item; c/l/t no rodapé.
 * Componente de servidor: busca o item já filtrando pelo escritório.
 */
import Link from "@/components/link";
import type { ReactNode } from "react";
import { CalendarClock, ExternalLink, FileText, KanbanSquare, Link2, MapPin, Repeat, User } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { setOnboardingStep } from "@/lib/onboarding";
import { hojeBR } from "@/lib/sync";
import { fmtBR, fromISO, type PrazoStep } from "@/lib/prazos";
import { ActionButton } from "@/components/app/action";
import { PrazoExplicacao } from "@/components/prazo-explicacao";
import { SituacaoPrazo, Urgencia, dmy, feriadosDoTribunal, escoposDe, partesResumo, diaBR, addDiasISO } from "@/components/app/bits";
import { confirmDeadline, createProcessAndConfirmDeadline, markDeadlineDone, discardDeadline, markPublicationRead } from "@/app/app/actions";
import { deleteEventAction } from "@/app/app/_actions/agenda";
import { DrawerShell, AcaoEFecha } from "@/app/app/(shell)/agenda/quick-view-client";
import { EventForm, type Opcao } from "@/app/app/(shell)/agenda/event-form";
import { tipo, IconeTipo } from "@/app/app/(shell)/agenda/tipos";
import { VincularProcesso } from "@/app/app/(shell)/agenda/vincular-processo";
import { membrosDoEscritorio } from "@/app/app/(shell)/processos/membros";
import { QuickTaskButton, QuickViewKeys, type QvMembro } from "@/components/app/quick-view-actions";
import { DobroDuvida } from "@/components/app/dobro-duvida";
import { SeloStatusPrazo } from "@/components/app/selo-status-prazo";

export type QuickTipo = "prazo" | "evento" | "pub";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lê `?abrir=` ("prazo:<uuid>"). Também aceita o formato "prazo-<uuid>". */
export function parseAbrir(v?: string | string[] | null): { tipo: QuickTipo; id: string } | null {
  const s = Array.isArray(v) ? v[v.length - 1] : v;
  const m = /^(prazo|evento|pub|intimacao)[:-](.+)$/i.exec(s ?? "");
  if (!m || !UUID.test(m[2])) return null;
  const t = m[1].toLowerCase();
  return { tipo: t === "intimacao" ? "pub" : (t as QuickTipo), id: m[2].toLowerCase() };
}

/** URL da página com `abrir` (preserva os outros parâmetros de `base`). */
export function abrirHref(base: string, ref: string) {
  return `${base}${base.includes("?") ? "&" : "?"}abrir=${encodeURIComponent(ref)}`;
}

const STATUS: Record<string, { txt: string; cls: string }> = {
  sugerido: { txt: "A confirmar", cls: "border-warn/40 bg-warn-50 text-ink" },
  confirmado: { txt: "Confirmado", cls: "border-brand/30 bg-brand-50 text-brand-700" },
  cumprido: { txt: "Cumprido", cls: "border-line bg-sunken text-muted" },
  descartado: { txt: "Descartado", cls: "border-line bg-sunken text-muted" },
  cancelado: { txt: "Cancelado no DJEN", cls: "border-danger/30 bg-danger-50 text-danger" },
};

const hmBR = (ts: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Sao_Paulo" }).format(new Date(ts));
const extenso = (iso: string) => new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

type Explanation = { steps?: PrazoStep[]; resumo?: string; avisos?: string[]; trecho?: string | null; origem?: string; observacoes?: string | null; dobro_para?: string };

export async function QuickView({ abrir, base, lista = [], opcoes }: {
  abrir?: string | string[] | null;
  /** URL atual sem `abrir` (fechar volta para cá) */
  base: string;
  /** refs ("prazo:<id>") na ordem da página, para "N de M" */
  lista?: string[];
  /** listas para editar compromisso dentro da gaveta (Agenda) */
  opcoes?: { processos: Opcao[]; membros: Opcao[]; clientes?: Opcao[] | null; doneBase: string };
}) {
  const ref = parseAbrir(abrir);
  if (!ref) return null;
  const key = `${ref.tipo}:${ref.id}`;
  const idx = lista.indexOf(key);
  const nav = idx >= 0 ? {
    pos: { n: idx + 1, total: lista.length },
    prevHref: idx > 0 ? abrirHref(base, lista[idx - 1]) : null,
    nextHref: idx < lista.length - 1 ? abrirHref(base, lista[idx + 1]) : null,
  } : { pos: null, prevHref: null, nextHref: null };

  const ctx = await requireOffice();
  // "Criar tarefa" só para quem pode mexer em tarefas (a ação confere de novo no servidor)
  const podeTarefa = await can({ supabase: ctx.supabase, office: ctx.office, user: ctx.user }, "tarefa.editar").catch(() => false);
  const membros: QvMembro[] | null = podeTarefa
    ? (await membrosDoEscritorio(ctx.supabase, ctx.office.id, ctx.user.id).catch(() => [])).map((m) => ({ id: m.id, nome: m.nome }))
    : null;
  const props = { ctx, id: ref.id, base, self: abrirHref(base, key), opcoes, membros };
  const content = ref.tipo === "prazo" ? await PrazoView(props) : ref.tipo === "evento" ? await EventoView(props) : await PubView(props);
  // Escritório › Preferências › "Atalhos de uma letra" (mesma leitura do layout): desligado = j/k e c/l/t não agem
  const prefs = ctx.profile?.prefs && typeof ctx.profile.prefs === "object" ? (ctx.profile.prefs as { atalhos?: boolean }) : {};
  const atalhosLigados = prefs.atalhos !== false;

  return (
    <DrawerShell title={content.title} eyebrow={content.eyebrow} closeHref={base} prevHref={nav.prevHref} nextHref={nav.nextHref} pos={nav.pos}
      letras={atalhosLigados} teclas={content.atalhos ?? []}>
      <QuickViewKeys enabled={atalhosLigados} />
      {content.body}
    </DrawerShell>
  );
}

type ViewProps = {
  ctx: Awaited<ReturnType<typeof requireOffice>>;
  id: string; base: string; self: string;
  opcoes?: { processos: Opcao[]; membros: Opcao[]; clientes?: Opcao[] | null; doneBase: string };
  /** equipe para "Criar tarefa"; null = sem permissão de tarefa */
  membros: QvMembro[] | null;
};
/** `atalhos`: teclas que valem nesta gaveta (só as que têm botão na tela), mostradas no rodapé. */
type View = { title: string; eyebrow?: string; body: ReactNode; atalhos?: [string, string][] };

const naoAchado = (o: string): View => ({
  title: "Não encontrado",
  body: <p className="text-body text-muted">{o} não existe mais ou não é deste escritório.</p>,
});

async function nomeDe(ctx: ViewProps["ctx"], userId?: string | null) {
  if (!userId) return null;
  const { data } = await ctx.supabase.from("profiles").select("full_name, email").eq("id", userId).maybeSingle();
  return (data?.full_name as string | null) || (data?.email as string | null) || null;
}

/* ---------------- Prazo ---------------- */

async function PrazoView({ ctx, id, opcoes, membros }: ViewProps): Promise<View> {
  const { supabase, office, user } = ctx;
  // Botões seguem a permissão da pessoa (a ação confere de novo no servidor)
  const [podeConfirmar, podeBaixar, podeDescartar, verCliente, verPub] = await Promise.all([
    can({ supabase, office, user }, "prazo.confirmar"),
    can({ supabase, office, user }, "prazo.baixar"),
    can({ supabase, office, user }, "prazo.descartar"),
    can({ supabase, office, user }, "cliente.ver"),
    can({ supabase, office, user }, "pub.ver"),
  ]);
  const { data: d } = await supabase.from("deadlines")
    .select("id, title, status, data_fim, data_inicio, meta_interna, prazo_dias, contagem, em_dobro, fundamento, explanation, conferido_tribunal, publication_id, process_id, assigned_to, processes(id, numero_mask, tribunal, clients(name)), publications(id, tribunal, numero_processo_mask, data_disponibilizacao, ai_title, ai_summary, destinatarios, ai_json)")
    .eq("id", id).eq("office_id", office.id).maybeSingle();
  if (!d) return naoAchado("Este prazo");

  const procRaw = d.processes as unknown as { id: string; numero_mask: string | null; tribunal: string | null; clients: { name: string | null } | null } | null;
  // Sem cliente.ver: o nome do cliente não aparece. Sem pub.ver: o resumo da publicação de origem também não.
  const proc = procRaw && !verCliente ? { ...procRaw, clients: null } : procRaw;
  const pubRaw = d.publications as unknown as { id: string; tribunal: string | null; numero_processo_mask: string | null; data_disponibilizacao: string | null; ai_title: string | null; ai_summary: string | null; destinatarios: unknown; ai_json: { partes?: unknown } | null } | null;
  const pub = verPub ? pubRaw : null;
  const ex =(d.explanation && !Array.isArray(d.explanation) ? d.explanation : {}) as Explanation;
  const tribunal = proc?.tribunal ?? pub?.tribunal ?? null;
  const hoje = hojeBR();
  const fim = (d.data_fim as string | null) ?? null;
  const lo = fim && fim < hoje ? fim : hoje, hi = fim && fim > hoje ? fim : hoje;
  const [{ data: ferRows }, responsavel] = await Promise.all([
    supabase.from("holidays").select("day, scope").in("scope", escoposDe([tribunal])).gte("day", addDiasISO(lo, -10)).lte("day", addDiasISO(hi, 10)),
    nomeDe(ctx, d.assigned_to as string | null),
  ]);
  const feriados = feriadosDoTribunal(ferRows ?? [], tribunal);
  const status = String(d.status);
  const st = STATUS[status] ?? STATUS.sugerido;
  const aberto = status === "sugerido" || status === "confirmado";
  const partes = partesResumo(pub?.destinatarios, pub?.ai_json?.partes);
  const numero = proc?.numero_mask ?? pub?.numero_processo_mask ?? null;
  const legendaId = `qv-leg-${id}`;
  const confirmavel = aberto && status === "sugerido" && podeConfirmar && !!(d.process_id || d.publication_id);

  // Primeiros passos: "Ver como um prazo foi contado" se completa ao abrir a conta de um prazo aqui.
  const obSteps = (office.onboarding as { steps?: Record<string, boolean> } | null)?.steps ?? {};
  if (ex.steps?.length && !obSteps.ver_prazo) {
    try { await setOnboardingStep(office.id, "ver_prazo"); } catch { /* não impede a gaveta */ }
  }

  // Prazo lançado à mão sem processo: lista para ligar a um processo (sem isso não dá para confirmar)
  const precisaProcesso = aberto && !d.process_id && !d.publication_id;
  let processosParaLigar: Opcao[] = [];
  if (precisaProcesso) {
    if (opcoes?.processos) processosParaLigar = opcoes.processos;
    else {
      const { data: ps } = await supabase.from("processes").select("id, numero, numero_mask, clients(name)")
        .eq("office_id", office.id).order("created_at", { ascending: false }).limit(500);
      processosParaLigar = ((ps ?? []) as unknown as { id: string; numero: string; numero_mask: string | null; clients: { name: string | null } | null }[])
        .map((p) => ({ id: p.id, label: `${p.numero_mask ?? p.numero}${verCliente && p.clients?.name ? ` · ${p.clients.name}` : ""}` }));
    }
  }

  return {
    eyebrow: "Prazo",
    title: String(d.title),
    body: (
      <div className="space-y-6 text-small text-ink-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* O carimbo curto bate só no ato de confirmar (não ao abrir um prazo já confirmado nem ao passar com J/K). */}
          <SeloStatusPrazo id={String(d.id)} status={status} cls={st.cls} txt={st.txt} />
          {d.em_dobro && <span className="badge border-info/30 bg-info-50 text-info">em dobro{d.fundamento ? ` · ${d.fundamento}` : ""}</span>}
          {aberto && pub && <DobroDuvida destinatarios={pub.destinatarios} partes={pub.ai_json?.partes} emDobro={!!d.em_dobro} href={`/app/publicacoes/${pub.id}#h-dl-${d.id}`} />}
          {d.conferido_tribunal && <span className="badge border-brand/30 bg-brand-50 text-brand-700">conferido no tribunal</span>}
          {ex.origem === "manual" && <span className="badge border-line bg-sunken text-muted">lançado à mão</span>}
          {!d.process_id && <span className="badge border-warn/40 bg-warn-50 text-warn">processo não cadastrado</span>}
        </div>

        <div className="rounded-2xl border border-line bg-sunken p-5">
          <p className="eyebrow">Vencimento</p>
          <p className="mt-1 text-title tabular-nums text-ink">{fim ? fmtBR(fim) : "Sem data"}</p>
          {aberto && <SituacaoPrazo fim={fim} meta={d.meta_interna as string | null} hoje={hoje} feriados={feriados} className="mt-1 block text-ui" />}
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 border-t border-line pt-3 text-small">
            {d.meta_interna && d.meta_interna !== fim && <><dt className="text-muted">Meta interna</dt><dd className="text-data text-ink">{dmy(d.meta_interna as string)}</dd></>}
            {d.data_inicio && <><dt className="text-muted">Início da contagem</dt><dd className="text-data text-ink">{dmy(d.data_inicio as string)}</dd></>}
            {d.prazo_dias && <><dt className="text-muted">Prazo</dt><dd className="text-ink"><span className="tabular-nums">{d.prazo_dias}</span> dias {d.contagem === "corridos" ? "corridos" : "úteis"}{d.em_dobro ? " (em dobro)" : ""}</dd></>}
            {tribunal && <><dt className="text-muted">Tribunal</dt><dd className="text-data text-ink">{tribunal}</dd></>}
            {responsavel && <><dt className="text-muted">Responsável</dt><dd className="text-ink">{responsavel}</dd></>}
          </dl>
        </div>

        {(numero || partes || proc?.clients?.name) && (
          <div>
            {partes && <p className="text-ui text-ink">{partes}</p>}
            {numero && <p className="mt-0.5 text-data text-muted">{numero}</p>}
            {proc?.clients?.name && <p className="mt-1 text-small text-ink-2"><span className="text-muted">Cliente:</span> {proc.clients.name}</p>}
          </div>
        )}

        {aberto && (
          <div className="flex flex-wrap items-start gap-2">
            {status === "sugerido" && podeConfirmar && (
              d.process_id ? (
                <span data-qv-key="c"><ActionButton action={confirmDeadline.bind(null, id)} className="btn-brand" title="Confirmar prazo (c)" confirm={`Confirmar o prazo com vencimento em ${dmy(fim)}? Ele vai para a Agenda e o Board.`}>Confirmar prazo</ActionButton></span>
              ) : d.publication_id ? (
                <span data-qv-key="c"><ActionButton action={createProcessAndConfirmDeadline.bind(null, id)} className="btn-brand" title="Confirmar prazo (c)" confirm={`Cadastrar o processo e confirmar o prazo com vencimento em ${dmy(fim)}?`}>Cadastrar processo e confirmar</ActionButton></span>
              ) : (
                <ActionButton action={confirmDeadline.bind(null, id)} className="btn-brand" disabled describedBy={legendaId}>Confirmar prazo</ActionButton>
              )
            )}
            {status === "confirmado" && podeBaixar && (
              <ActionButton action={markDeadlineDone.bind(null, id)} className="btn-primary" confirm={`Dar baixa em "${d.title}"? O prazo sai das listas e a tarefa vai para Feito.`}>Já foi cumprido</ActionButton>
            )}
            {podeDescartar && (
              <ActionButton action={discardDeadline.bind(null, id)} confirm={`Descartar "${d.title}"? Ele sai da Agenda e do Board.`}>Descartar</ActionButton>
            )}
          </div>
        )}
        {precisaProcesso && (
          <div className="rounded-lg border border-warn/40 bg-warn-50 p-3">
            <p id={legendaId} className="mb-2 text-small text-ink">
              {status === "sugerido" ? "Para confirmar, o prazo precisa de um processo." : "Este prazo ainda não está ligado a um processo."}
              {" "}Não achou? <Link href="/app/processos?novo=1" className="btn-link text-small">Cadastrar processo</Link>
            </p>
            <VincularProcesso deadlineId={id} processos={processosParaLigar} />
          </div>
        )}
        {aberto && ((status === "sugerido" && !podeConfirmar) || (status === "confirmado" && !podeBaixar)) && (
          <p className="text-caption text-muted">{status === "sugerido" ? "Confirmar" : "Dar baixa"} depende de permissão. Peça a um(a) sócio(a).</p>
        )}

        {(ex.resumo || ex.steps?.length) && (
          <section aria-labelledby="qv-conta">
            <h3 id="qv-conta" className="mb-2 text-ui text-ink">Como contamos</h3>
            {ex.resumo && <p className="mb-3 text-ink-2">{ex.resumo}</p>}
            {ex.steps?.length ? <PrazoExplicacao steps={ex.steps} avisos={ex.avisos} compact /> : null}
          </section>
        )}
        {ex.trecho && verPub && (
          <section aria-labelledby="qv-trecho">
            <h3 id="qv-trecho" className="mb-1.5 text-ui text-ink">Trecho da publicação</h3>
            <blockquote className="rounded-r-lg border-l-2 border-brand bg-brand-50 px-4 py-3 font-serif text-[0.9375rem] leading-relaxed text-ink">{ex.trecho}</blockquote>
          </section>
        )}
        {ex.observacoes && <p className="rounded-lg bg-sunken px-3 py-2 text-ink-2"><span className="font-semibold text-ink">Observações:</span> {ex.observacoes}</p>}

        {pub && (
          <section aria-labelledby="qv-origem" className="rounded-lg border border-line p-4">
            <h3 id="qv-origem" className="eyebrow mb-1">Publicação de origem</h3>
            <p className="text-ui text-ink">{pub.ai_title ?? pub.numero_processo_mask ?? "Publicação"}</p>
            <p className="mt-0.5 text-caption text-muted"><span className="font-mono">{pub.tribunal ?? "—"}</span> · disponibilizada em <span className="font-mono tabular-nums">{dmy(pub.data_disponibilizacao)}</span></p>
            {pub.ai_summary && <p className="mt-2 line-clamp-4 text-ink-2">{pub.ai_summary}</p>}
          </section>
        )}

        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {pub && <Link href={`/app/publicacoes/${pub.id}`} className="btn-ghost"><FileText size={16} aria-hidden />Abrir a publicação</Link>}
          {proc && <Link href={`/app/processos/${proc.id}`} className="btn-ghost"><ExternalLink size={16} aria-hidden />Ficha do processo</Link>}
          {fim && <Link href={`/app/agenda?v=semana&d=${fim}`} className="btn-ghost"><CalendarClock size={16} aria-hidden />Ver na Agenda</Link>}
          {status === "confirmado" && <Link href={`/app/board?tab=prazos&card=d.${d.id}`} className="btn-ghost"><KanbanSquare size={16} aria-hidden />Ver no Board</Link>}
          {membros && (
            <QuickTaskButton origem={`prazo:${id}`} tituloSugerido={String(d.title)} membros={membros} eu={user.id}
              processId={(d.process_id as string | null) ?? null}
              descricao={`Criada a partir do prazo “${String(d.title)}”${fim ? `, vencimento ${dmy(fim)}` : ""}${numero ? `, processo ${numero}` : ""}.`} />
          )}
        </div>
      </div>
    ),
    atalhos: [
      ...(confirmavel ? [["c", "confirmar prazo"] as [string, string]] : []),
      ...(membros ? [["t", "criar tarefa"] as [string, string]] : []),
    ],
  };
}

/* ---------------- Compromisso ---------------- */

type EvRow = {
  id: string; title: string; kind: string; description: string | null; starts_at: string; ends_at: string | null; all_day: boolean;
  process_id: string | null; assigned_to: string | null; deadline_id: string | null;
  location?: string | null; link?: string | null; recurrence?: string | null; series_id?: string | null;
  client_id?: string | null;
  processes: { id: string; numero_mask: string | null } | null;
};

async function EventoView(p: ViewProps): Promise<View> {
  const { ctx, id, base, self, opcoes } = p;
  const { supabase, office, user } = ctx;
  const cols: string = "id, title, kind, description, starts_at, ends_at, all_day, process_id, assigned_to, deadline_id, location, link, recurrence, series_id, processes(id, numero_mask)";
  const buscar = (c: string) => supabase.from("events").select(c).eq("id", id).eq("office_id", office.id).maybeSingle();
  let r = await buscar(`${cols}, client_id`);
  if (r.error) r = await buscar(cols); // sem events.client_id (migração 20261208000500_1 pendente)
  if (r.error) r = await buscar(cols.replace(", location, link, recurrence, series_id", "")); // migração da Agenda ainda não aplicada
  const e = r.data as unknown as EvRow | null;
  if (!e) return naoAchado("Este compromisso");
  if (e.deadline_id) return PrazoView({ ...p, id: e.deadline_id });

  const t = tipo(e.kind);
  const dia = diaBR(e.starts_at);
  const quando = `${extenso(dia)}${e.all_day ? " · dia inteiro" : ` · ${hmBR(e.starts_at)}${e.ends_at ? ` às ${hmBR(e.ends_at)}` : ""}`}`;
  const responsavel = await nomeDe(ctx, e.assigned_to);
  // Quanto falta (dias corridos até o dia do compromisso) e duração, quando começa e termina no mesmo dia.
  const faltam = Math.round((fromISO(dia).getTime() - fromISO(hojeBR()).getTime()) / 86_400_000);
  const relativo = faltam === 0 ? "hoje" : faltam === 1 ? "amanhã" : faltam > 1 ? `em ${faltam} dias` : faltam === -1 ? "ontem" : `há ${-faltam} dias`;
  const minutos = !e.all_day && e.ends_at && diaBR(e.ends_at) === dia ? Math.round((new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime()) / 60_000) : 0;
  const duracao = minutos > 0 ? [Math.floor(minutos / 60) ? `${Math.floor(minutos / 60)} h` : null, minutos % 60 ? `${minutos % 60} min` : null].filter(Boolean).join(" ") : null;
  const REC: Record<string, string> = { semanal: "Repete toda semana", quinzenal: "Repete a cada 2 semanas", mensal: "Repete todo mês", anual: "Repete todo ano" };

  return {
    eyebrow: t.label,
    title: e.title,
    body: (
      <div className="space-y-6 text-small text-ink-2">
        <div className="rounded-2xl border border-line bg-sunken p-5">
          <p className="flex items-center gap-2 text-ui text-ink first-letter:uppercase"><IconeTipo kind={e.kind} size={16} />{quando}</p>
          <p className="mt-1 text-small text-muted">
            <span className={faltam === 0 || faltam === 1 ? "font-semibold text-ink" : faltam < 0 ? "" : "text-ink-2"}>{relativo.charAt(0).toUpperCase() + relativo.slice(1)}</span>
            {duracao && <> · duração de <span className="tabular-nums">{duracao}</span></>}
          </p>
          <ul className="mt-2 space-y-1 text-ink-2">
            {e.processes?.numero_mask && <li><Link href={`/app/processos/${e.processes.id}`} className="text-data text-ink underline decoration-line-strong underline-offset-2 hover:decoration-ink">{e.processes.numero_mask}</Link></li>}
            {e.location && <li className="flex items-center gap-1.5"><MapPin size={14} aria-hidden />{e.location}</li>}
            {e.link && <li className="flex items-center gap-1.5"><Link2 size={14} aria-hidden /><a href={e.link} target="_blank" rel="noopener noreferrer nofollow" className="btn-link truncate">{e.link.replace(/^https?:\/\//, "").slice(0, 60)}</a></li>}
            {responsavel && <li className="flex items-center gap-1.5"><User size={14} aria-hidden />{responsavel}</li>}
            {e.recurrence && <li className="flex items-center gap-1.5"><Repeat size={14} aria-hidden />{REC[e.recurrence] ?? "Repete"}</li>}
          </ul>
        </div>
        {e.description && <p className="whitespace-pre-line text-ink-2">{e.description}</p>}

        <div className="flex flex-wrap gap-2">
          <AcaoEFecha action={deleteEventAction.bind(null, e.id, false)} closeHref={base} confirm={`Excluir "${e.title}"${e.series_id ? " (só esta vez)" : ""}?`}>{e.series_id ? "Excluir só esta" : "Excluir"}</AcaoEFecha>
          {e.series_id && <AcaoEFecha action={deleteEventAction.bind(null, e.id, true)} closeHref={base} confirm={`Excluir "${e.title}" desta data em diante?`}>Excluir esta e as próximas</AcaoEFecha>}
          {!opcoes && <Link href={abrirHref(`/app/agenda?v=semana&d=${dia}`, `evento:${e.id}`)} className="btn-ghost">Editar na Agenda</Link>}
          {e.processes && <Link href={`/app/processos/${e.processes.id}`} className="btn-ghost"><ExternalLink size={16} aria-hidden />Ficha do processo</Link>}
          {p.membros && (
            <QuickTaskButton origem={`evento:${e.id}`} tituloSugerido={`Preparar: ${e.title}`} membros={p.membros} eu={user.id}
              processId={e.process_id}
              descricao={`Criada a partir de “${e.title}” (${quando}).`} />
          )}
        </div>

        {opcoes && (
          <details className="rounded-lg border border-line px-3 py-2">
            <summary className="cursor-pointer text-ui text-ink">Editar</summary>
            <div className="mt-3">
              <EventForm
                processos={e.process_id && !opcoes.processos.some((o) => o.id === e.process_id)
                  ? [{ id: e.process_id, label: e.processes?.numero_mask ?? "Processo atual" }, ...opcoes.processos]
                  : opcoes.processos}
                membros={opcoes.membros} userId={user.id} cancelHref={self} doneBase={opcoes.doneBase}
                clientes={e.client_id === undefined ? null : (opcoes.clientes ?? null)}
                defaults={{
                  id: e.id, kind: e.kind, title: e.title, date: dia, allDay: e.all_day,
                  time: e.all_day ? undefined : hmBR(e.starts_at), endTime: e.ends_at && !e.all_day ? hmBR(e.ends_at) : undefined,
                  processId: e.process_id, clientId: e.client_id ?? null, assignedTo: e.assigned_to, location: e.location ?? null, link: e.link ?? null, description: e.description,
                }} />
            </div>
          </details>
        )}
      </div>
    ),
    atalhos: p.membros ? [["t", "criar tarefa"]] : [],
  };
}

/* ---------------- Publicação ---------------- */

async function PubView({ ctx, id, base, membros }: ViewProps): Promise<View> {
  const { supabase, office } = ctx;
  // Sem pub.ver a gaveta não carrega nada da publicação (as telas de publicações já barram; aqui é o ?abrir=pub:).
  if (!(await can({ supabase, office, user: ctx.user }, "pub.ver"))) {
    return {
      title: "Sem acesso às publicações",
      body: <p className="text-body text-muted">Sua função não permite ver publicações. Peça acesso a um(a) sócio(a).</p>,
    };
  }
  const { data: p } = await supabase.from("publications")
    .select("id, status, ai_title, ai_summary, ai_ato, ai_providencia, ai_urgencia, ai_status, tribunal, orgao, numero_processo_mask, data_disponibilizacao, destinatarios, ai_json, process_id")
    .eq("id", id).eq("office_id", office.id).maybeSingle();
  if (!p) return naoAchado("Esta publicação");
  const { data: dls } = await supabase.from("deadlines").select("id, title, status, data_fim").eq("office_id", office.id).eq("publication_id", id).in("status", ["sugerido", "confirmado"]).order("data_fim").limit(5);
  const aiJ = (p.ai_json && typeof p.ai_json === "object" ? p.ai_json : {}) as { partes?: unknown; prazo_confianca?: string; prazo_alertas?: unknown };
  const partes = partesResumo(p.destinatarios, aiJ.partes);
  const confBaixa = aiJ.prazo_confianca === "baixa";
  const alertas = Array.isArray(aiJ.prazo_alertas) ? aiJ.prazo_alertas.filter((a): a is string => typeof a === "string" && !!a.trim()) : [];
  const nova = p.status === "nova";
  const podeTriar = nova && await can({ supabase, office, user: ctx.user }, "pub.triar");
  // "c" aqui leva ao prazo sugerido (na mesma gaveta), onde ele é confirmado
  const sugerido = (dls ?? []).find((d) => d.status === "sugerido");
  const titulo = String(p.ai_title ?? p.numero_processo_mask ?? "Publicação");

  return {
    eyebrow: "Publicação",
    title: titulo,
    body: (
      <div className="space-y-6 text-small text-ink-2">
        <div className="flex flex-wrap items-center gap-2 text-caption text-muted">
          <Urgencia v={p.ai_urgencia as string | null} />
          <span className="font-mono font-medium text-ink-2">{p.tribunal ?? "—"}</span>
          <span>· disponibilizada em <span className="font-mono tabular-nums">{dmy(p.data_disponibilizacao as string | null)}</span></span>
          {!nova && <span className="badge border-line bg-sunken text-muted">{p.status === "arquivada" ? "lida, sem providência" : "lida"}</span>}
        </div>
        {(partes || p.numero_processo_mask) && (
          <div>
            {partes && <p className="text-ui text-ink">{partes}</p>}
            {p.numero_processo_mask && <p className="mt-0.5 text-data text-muted">{p.numero_processo_mask}</p>}
            {p.orgao && <p className="mt-1 text-small text-ink-2">{p.orgao}</p>}
          </div>
        )}
        <section aria-labelledby="qv-resumo">
          <h3 id="qv-resumo" className="mb-1.5 text-ui text-ink">Resumo</h3>
          <p className="text-body text-ink-2">{p.ai_status === "done" ? (p.ai_summary ?? "Sem resumo.") : p.ai_status === "skipped" ? "Sem resumo automático. Leia o texto integral." : p.ai_status === "error" ? "Resumo indisponível agora. Leia o texto integral." : "Resumo em preparação…"}</p>
          {p.ai_providencia && <p className="mt-2 text-ink"><span className="font-semibold">Providência sugerida:</span> {p.ai_providencia}</p>}
          <p className="mt-2 text-caption text-muted">Resumo feito por IA. Confira no texto integral antes de decidir.</p>
        </section>

        {(confBaixa || alertas.length > 0) && (
          <div role="note" className="rounded-lg border border-warn/40 bg-warn-50 p-3 text-ink">
            <p className="font-semibold">{confBaixa ? "Prazo com leitura incerta: confira no texto integral" : "Pontos de atenção no prazo"}</p>
            {confBaixa && <p className="mt-0.5 text-small text-ink-2">A IA não teve segurança para sugerir o prazo automaticamente. Lance ou confira o prazo à mão.</p>}
            {alertas.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5 text-small text-ink-2">{alertas.map((a, i) => <li key={i}>{a}</li>)}</ul>}
          </div>
        )}

        {dls?.length ? (
          <section aria-labelledby="qv-prazos" className="rounded-lg border border-line p-4">
            <h3 id="qv-prazos" className="eyebrow mb-1">Prazo desta publicação</h3>
            <ul className="space-y-1">
              {dls.map((d) => (
                <li key={d.id as string}>
                  <Link href={abrirHref(base, `prazo:${d.id}`)} scroll={false} className="flex items-center justify-between gap-2 hover:underline"
                    data-qv-key={sugerido && d.id === sugerido.id ? "c" : undefined}>
                    <span className="truncate text-ink">{d.title as string}</span>
                    <span className="shrink-0 text-caption text-muted">{d.status === "sugerido" ? "a confirmar · " : ""}<span className="font-mono tabular-nums">{dmy(d.data_fim as string | null)}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          <Link href={`/app/publicacoes/${p.id}`} className="btn-primary"><FileText size={16} aria-hidden />Abrir e decidir</Link>
          {podeTriar && (
            <span data-qv-key="l">
              <ActionButton action={markPublicationRead.bind(null, id, true)} title="Lida, sem providência (l)"
                confirm={sugerido ? "Marcar como lida, sem providência? O prazo sugerido desta publicação será descartado." : "Marcar como lida, sem providência?"}>
                Lida, sem providência
              </ActionButton>
            </span>
          )}
          {membros && (
            <QuickTaskButton origem={`pub:${p.id}`} tituloSugerido={p.ai_providencia ? String(p.ai_providencia) : titulo} membros={membros} eu={ctx.user.id} />
          )}
        </div>
      </div>
    ),
    atalhos: [
      ...(sugerido ? [["c", "ver o prazo para confirmar"] as [string, string]] : []),
      ...(podeTriar ? [["l", "lida, sem providência"] as [string, string]] : []),
      ...(membros ? [["t", "criar tarefa"] as [string, string]] : []),
    ],
  };
}
