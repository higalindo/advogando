import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { hojeBR } from "@/lib/sync";
import { calendarioContagem, escoposFeriados } from "@/lib/cnj";
import { VenceEm, SectionHeader, dmy, diaBR, IconeEvento, TIPO_EVENTO } from "@/components/app/bits";
import { SeloPrazo, Etiqueta, corDaArea } from "../visual";
import { LinhaDoTempo, type ItemLinha } from "./linha-do-tempo";
import { CalendarioSelo } from "../novo-form";
import { areaLabel, faseLabel, formatValorBR, nomeNorm, poloPalavra, iaProcessoLigada, type Polo } from "../dados";
import { membrosDoEscritorio } from "../membros";
import { ProcessEditor } from "./editor";
import { PartesDoProcesso, type ParteFicha } from "./partes";
import { FichaAcoes } from "./acoes";
import { DespesasDoProcesso } from "@/components/app/financeiro/despesas-do-processo";

export const metadata: Metadata = { title: "Processo" };
// "Buscar publicações" consulta o DJEN dentro da server action (até ~40 s).
export const maxDuration = 120;

type Pub = { id: string; ai_title: string | null; ai_summary: string | null; ai_urgencia: string | null; data_disponibilizacao: string; status: string; ativo?: boolean | null; meio?: string | null; motivo_cancelamento?: string | null; tipo_documento?: string | null };
type Parte = { id: string; nome: string; polo: Polo; documento: string | null; client_id: string | null; origem: string };

const STATUS_LABEL: Record<string, string> = { ativo: "Ativo", suspenso: "Suspenso", arquivado: "Arquivado" };

/** Registros do histórico (activity_log) em palavras. */
const ACAO_LABEL: Record<string, string> = {
  "process.created": "Processo cadastrado",
  "process.batch_created": "Processo cadastrado em lote",
  "process.updated": "Dados do processo alterados",
  "process.area": "Área alterada",
  "process.etapa": "Fase alterada",
  "process.party_added": "Parte incluída",
  "process.party_removed": "Parte removida",
  "process.client_from_party": "Cliente ligado pela parte",
  "process.djen_lookup": "Dados completados pelo DJEN",
  "process.ai_suggest": "IA sugeriu dados",
  "process.ai_applied": "Sugestões da IA aplicadas",
  "process.ai_etapas": "IA sugeriu a fase",
};

export default async function ProcessoDetalhe({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await requireOffice();
  const { supabase, office, user } = ctx;
  // cliente.ver / pub.ver (sócio sempre vê): sem a permissão, nomes de clientes e publicações não aparecem aqui.
  const socioCtx = ctx.role === "owner" || ctx.role === "admin";
  const [verClientes, verPubs] = await Promise.all([
    socioCtx || can(ctx, "cliente.ver"),
    socioCtx || can(ctx, "pub.ver"),
  ]);
  const { data: p } = await supabase.from("processes").select("*, clients(id, name)").eq("id", id).eq("office_id", office.id).maybeSingle();
  if (!p) notFound();

  const pubsQuery = (completo: boolean) => completo
    ? supabase.from("publications").select("id, ai_title, ai_summary, ai_urgencia, data_disponibilizacao, status, ativo, meio, motivo_cancelamento, tipo_documento")
      .eq("office_id", office.id).eq("process_id", id).order("data_disponibilizacao", { ascending: false }).limit(50)
    : supabase.from("publications").select("id, ai_title, ai_summary, ai_urgencia, data_disponibilizacao, status")
      .eq("office_id", office.id).eq("process_id", id).order("data_disponibilizacao", { ascending: false }).limit(50);
  const escopos = escoposFeriados(p.tribunal);
  // Quais calendários (escopos da tabela holidays) têm registro, para o selo do item 17.
  const contagensP = Promise.all(escopos.map((s) =>
    supabase.from("holidays").select("day", { count: "exact", head: true }).eq("scope", s).then((r) => r.count ?? 0)));
  const hoje = hojeBR();
  const [pubsRes, { data: dlsRaw }, { data: clients }, contagens, partesRes, membros, { data: evsRaw }, { data: tasksRaw }] = await Promise.all([
    verPubs ? pubsQuery(true) : Promise.resolve({ data: [] as Pub[], error: null }),
    supabase.from("deadlines").select("id, title, data_fim, meta_interna, status, publication_id").eq("office_id", office.id).eq("process_id", id)
      .neq("status", "descartado").order("data_fim", { ascending: false }).limit(100),
    verClientes
      ? supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").limit(1000)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    contagensP,
    supabase.from("process_parties").select("id, nome, polo, documento, client_id, origem").eq("office_id", office.id).eq("process_id", id)
      .order("polo").order("nome").limit(200),
    membrosDoEscritorio(supabase, office.id, user.id),
    // Compromissos de hoje em diante (00:00 de Brasília)
    supabase.from("events").select("id, title, kind, starts_at, all_day").eq("office_id", office.id).eq("process_id", id)
      .gte("starts_at", `${hoje}T00:00:00-03:00`).order("starts_at").limit(8),
    supabase.from("tasks").select("id, title, col, due_date").eq("office_id", office.id).eq("process_id", id)
      .neq("col", "feito").is("archived_at", null).order("due_date", { ascending: true, nullsFirst: false }).limit(10),
  ]);
  const eventos = (evsRaw ?? []) as { id: string; title: string; kind: string; starts_at: string; all_day: boolean }[];
  const tarefas = (tasksRaw ?? []) as { id: string; title: string; col: string; due_date: string | null }[];

  // Sem as colunas novas de publications (migração do DJEN não aplicada): lista sem elas.
  const pubs = ((pubsRes.error ? (await pubsQuery(false)).data : pubsRes.data) ?? []) as Pub[];
  const comFeriados = escopos.filter((_, i) => (contagens[i] ?? 0) > 0);
  const cal = calendarioContagem(p.tribunal, comFeriados);
  // Prazo cancelado no DJEN não aparece como pendente (filtrado aqui para não depender do valor novo do enum).
  const dls = ((dlsRaw ?? []) as { id: string; title: string; data_fim: string | null; meta_interna: string | null; status: string; publication_id: string | null }[]).filter((d) => d.status !== "cancelado");
  // ---------- Linha do tempo: tudo do processo (cada fonte falha sozinha, sem derrubar a página) ----------
  const [movsRes, evsTodosRes, tasksTodasRes, logRes] = await Promise.all([
    supabase.from("process_movements").select("id, nome, descricao, data_hora, grau, orgao").eq("office_id", office.id).eq("process_id", id)
      .order("data_hora", { ascending: false }).limit(300),
    supabase.from("events").select("id, title, kind, starts_at, all_day").eq("office_id", office.id).eq("process_id", id)
      .order("starts_at", { ascending: false }).limit(200),
    supabase.from("tasks").select("id, title, col, due_date, created_at, done_at, archived_at").eq("office_id", office.id).eq("process_id", id)
      .order("created_at", { ascending: false }).limit(200),
    // Histórico: sócios leem tudo; os demais, o que a política do Board libera (RLS).
    supabase.from("activity_log").select("id, action, user_id, created_at").eq("office_id", office.id).eq("entity", "process").eq("entity_id", id)
      .order("created_at", { ascending: false }).limit(200),
  ]);
  const movs = (movsRes.error ? [] : movsRes.data ?? []) as { id: string; nome: string; descricao: string | null; data_hora: string; grau: string | null; orgao: string | null }[];
  const nomeMembro = new Map(membros.map((m) => [m.id, m.nome]));
  const itens: ItemLinha[] = [];
  for (const x of pubs) {
    const cancelada = x.ativo === false;
    const selos: NonNullable<ItemLinha["selos"]> = [];
    if (cancelada) selos.push({ texto: "Cancelada no DJEN", tom: "danger" });
    else {
      if (x.ai_urgencia === "alta") selos.push({ texto: "Urgente", tom: "danger" });
      if (x.status === "nova") selos.push({ texto: "Nova", tom: "brand" });
    }
    if (x.meio === "E") selos.push({ texto: "Edital", tom: "info" });
    itens.push({
      id: x.id, tipo: "publicacao", quando: x.data_disponibilizacao.slice(0, 10), titulo: x.ai_title ?? x.tipo_documento ?? "Publicação",
      detalhe: cancelada && x.motivo_cancelamento ? `Motivo: ${x.motivo_cancelamento}` : x.ai_summary, href: `/app/publicacoes/${x.id}`, selos, riscado: cancelada,
    });
  }
  for (const m of movs) {
    const extra = m.descricao && m.descricao !== m.nome ? m.descricao : null;
    itens.push({
      id: m.id, tipo: "andamento", quando: m.data_hora, comHora: true, titulo: m.nome,
      detalhe: [extra, m.orgao, m.grau ? `grau ${m.grau}` : null].filter(Boolean).join(" · ") || null,
      selos: [{ texto: "DataJud", tom: "info" }],
    });
  }
  for (const d of dls) {
    if (!d.data_fim) continue;
    itens.push({
      id: d.id, tipo: "prazo", quando: d.data_fim, titulo: d.title,
      detalhe: d.meta_interna && d.meta_interna !== d.data_fim ? `Meta interna ${dmy(d.meta_interna)}` : null,
      href: d.publication_id ? `/app/publicacoes/${d.publication_id}` : null,
      selos: [d.status === "cumprido" ? { texto: "Cumprido", tom: "muted" } : d.status === "sugerido" ? { texto: "A confirmar", tom: "warn" } : { texto: "Confirmado", tom: "brand" }],
    });
  }
  for (const e of (evsTodosRes.error ? [] : evsTodosRes.data ?? []) as { id: string; title: string; kind: string; starts_at: string; all_day: boolean }[]) {
    itens.push({
      id: e.id, tipo: "evento", quando: e.all_day ? diaBR(e.starts_at) : e.starts_at, comHora: !e.all_day, titulo: e.title,
      detalhe: (TIPO_EVENTO[e.kind] ?? TIPO_EVENTO.outro).label, href: `/app/agenda?v=dia&d=${diaBR(e.starts_at)}`,
    });
  }
  for (const t of (tasksTodasRes.error ? [] : tasksTodasRes.data ?? []) as { id: string; title: string; col: string; due_date: string | null; created_at: string; done_at: string | null; archived_at: string | null }[]) {
    const feita = t.col === "feito" || !!t.done_at;
    itens.push({
      id: t.id, tipo: "tarefa", quando: feita && t.done_at ? t.done_at : t.due_date ?? t.created_at, comHora: false, titulo: t.title,
      detalhe: feita ? "Concluída" : t.due_date ? `Para ${dmy(t.due_date)}` : "Sem data",
      href: `/app/board?tab=tarefas&card=t.${t.id}`,
      selos: t.archived_at ? [{ texto: "Arquivada", tom: "muted" }] : feita ? [{ texto: "Feita", tom: "brand" }] : undefined,
    });
  }
  for (const a of (logRes.error ? [] : logRes.data ?? []) as { id: number; action: string; user_id: string | null; created_at: string }[]) {
    itens.push({
      id: String(a.id), tipo: "registro", quando: a.created_at, comHora: true, titulo: ACAO_LABEL[a.action] ?? "Alteração no processo",
      detalhe: a.user_id ? `Por ${a.user_id === user.id ? "você" : nomeMembro.get(a.user_id) ?? "alguém que saiu da equipe"}` : null,
    });
  }
  const avisosLinha: string[] = [];
  if (!verPubs) avisosLinha.push("Sua função não permite ver publicações; elas não aparecem aqui.");
  if (movsRes.error) avisosLinha.push("Os andamentos do DataJud aparecem aqui depois da atualização do banco.");
  const checadoEm = (p.datajud_checked_at as string | null | undefined) ?? null;
  if (!movsRes.error && !movs.length && checadoEm) avisosLinha.push(`Consultamos o DataJud em ${dmy(diaBR(checadoEm))} e ainda não há andamentos públicos deste processo.`);

  const clienteReal = p.clients as { id: string; name: string } | null;
  // Sem cliente.ver o embed clients(...) volta null pela RLS: o vínculo vem de p.client_id.
  // Mantém o vínculo (o editor não pode apagar o cliente sem querer), mas sem o nome.
  const clientId = ((p.client_id as string | null) ?? clienteReal?.id) || null;
  const cliente = !verClientes
    ? (clientId ? { id: clientId, name: "Cliente vinculado (sem acesso ao cadastro)" } : null)
    : clienteReal;
  const listaClientes = verClientes ? (clients ?? []) as { id: string; name: string }[] : cliente ? [cliente] : [];
  // "Mesmo nome de cliente" só com a lista real (o rótulo "Cliente vinculado..." não é nome de ninguém).
  const porNome = new Map((verClientes ? listaClientes : []).map((c) => [nomeNorm(c.name), c] as [string, { id: string; name: string }]));
  const partes: ParteFicha[] = ((partesRes.data ?? []) as Parte[]).map((x) => ({ ...x, igual: porNome.get(nomeNorm(x.nome)) ?? null }));
  const origem = (p.campos_origem ?? {}) as Record<string, string>;
  const responsavel = membros.find((m) => m.id === p.responsible_id);
  const iaLigada = iaProcessoLigada(office);
  const area = areaLabel(p.area), fase = faseLabel(p.etapa);
  const valor = typeof p.valor_causa_cents === "number" ? formatValorBR(p.valor_causa_cents) : null;
  const pendentes = dls.filter((d) => d.status === "sugerido" || d.status === "confirmado");
  const dadosFicha = {
    status: String(p.status ?? "ativo"), client_id: cliente?.id ?? null, polo: (p.polo as string | null) ?? null, notes: (p.notes as string | null) ?? "",
    tribunal: (p.tribunal as string | null) ?? null, classe: (p.classe as string | null) ?? null, orgao: (p.orgao as string | null) ?? null,
    area: (p.area as string | null) ?? null, fase: (p.etapa as string | null) ?? null,
    valor_causa_cents: typeof p.valor_causa_cents === "number" ? p.valor_causa_cents : null, responsible_id: (p.responsible_id as string | null) ?? null,
  };
  const horaBR = (ts: string) => new Date(ts).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="space-y-6">
      <Link href="/app/processos" className="btn-link inline-flex items-center gap-1 text-ink-2"><ArrowLeft size={14} strokeWidth={1.75} aria-hidden />Processos</Link>
      <header className="card space-y-4 p-6 max-sm:p-5">
        <div>
          <p className="eyebrow"><span className="font-mono tracking-normal">{p.tribunal ?? ""}</span>{p.tribunal && p.orgao ? " · " : ""}{p.orgao ?? ""}{!p.tribunal && !p.orgao ? "Tribunal não informado" : ""}</p>
          <h1 className="mono mt-2 text-[1.625rem] leading-tight font-semibold tracking-[-0.01em] text-ink max-sm:text-[1.3rem]">{p.numero_mask ?? p.numero}</h1>
          {p.classe && <p className="mt-1.5 text-title-3 font-normal text-ink-2">{p.classe}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={`badge rounded-md ${p.status === "arquivado" ? "border-line bg-sunken text-muted" : "border-brand-100 bg-brand-50 text-brand-700"}`}>{STATUS_LABEL[p.status] ?? p.status}</span>
            {fase && <span className="badge rounded-md border-line bg-canvas text-ink-2">{fase}</span>}
            {area && <Etiqueta cor={corDaArea(p.area)}>{area}</Etiqueta>}
            {valor && <span className="badge rounded-md border-line bg-canvas text-ink-2">Valor da causa <span className="mono text-ink">{valor}</span></span>}
          </div>
          <p className="mt-4 border-t border-line pt-4 text-body text-ink">
            <span className="text-muted">Cliente: </span> {cliente ? (verClientes ? <Link href={`/app/clientes/${cliente.id}`} className="btn-link">{cliente.name}</Link> : <span className="text-muted">vinculado (sem acesso ao cadastro)</span>) : <span className="text-muted">não informado</span>}
            {poloPalavra(p.polo) && <span className="text-muted"> ({poloPalavra(p.polo)})</span>}
            <span className="text-muted"> · Responsável: </span>{responsavel ? responsavel.nome : <span className="text-muted">{p.responsible_id ? "fora da equipe" : "ninguém"}</span>}
          </p>
        </div>
        <div className="max-w-xl"><CalendarioSelo cal={cal} /></div>
        <FichaAcoes processId={id} iaLigada={iaLigada} temPublicacoes={pubs.length > 0} />
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-8">
          <PartesDoProcesso processId={id} partes={partes} temCliente={!!cliente} clienteId={cliente?.id ?? null} />

          {/* Some sozinho para quem não acessa o financeiro ou sem a migração do financeiro */}
          <DespesasDoProcesso processId={id} />

          <section aria-labelledby="linha-titulo">
            <SectionHeader id="linha-titulo" title="Linha do tempo" count={itens.length || undefined}
              voice="Tudo o que aconteceu, do mais recente para o mais antigo." />
            <p className="hint -mt-1 mb-3">
              Publicações do DJEN, andamentos do DataJud, prazos, agenda, tarefas e alterações.
              {movs.length > 0 && <> Último andamento em <span className="font-mono tabular-nums">{dmy(diaBR(movs[0].data_hora))}</span>.</>}
            </p>
            <LinhaDoTempo itens={itens} avisos={avisosLinha} />
            {verPubs && !pubs.length && (
              <p className="mt-2 text-small text-muted">Nenhuma publicação ligada ainda. Use &quot;Buscar publicações (30 dias)&quot;; as próximas chegam pela captura.</p>
            )}
          </section>
        </div>

        <aside className="space-y-4">
          <section className="card p-5" aria-labelledby="prazos-titulo">
            <h2 id="prazos-titulo" className="text-overline text-ink-2">Prazos{pendentes.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {pendentes.length} em aberto</span> : null}</h2>
            <ul className="mt-3 divide-y divide-line text-ui font-normal">
              {dls.map((d) => (
                <li key={d.id} className="py-2.5 first:pt-0 last:pb-0">
                  {d.publication_id ? <Link href={`/app/publicacoes/${d.publication_id}`} className="font-medium text-ink hover:underline">{d.title}</Link> : <span className="font-medium text-ink">{d.title}</span>}
                  <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption">
                    {d.status === "cumprido" ? <span className="text-muted">cumprido</span> : <SeloPrazo iso={d.data_fim} hoje={hoje} />}
                    {d.status === "sugerido" && <span className="text-warn-700">a confirmar</span>}
                    {d.status !== "cumprido" && d.meta_interna && d.meta_interna !== d.data_fim && <span className="text-muted">meta <span className="font-mono">{dmy(d.meta_interna)}</span></span>}
                  </span>
                </li>
              ))}
              {!dls.length && <li className="font-voice text-[0.9375rem]">Sem prazos. Eles nascem das publicações deste processo.</li>}
            </ul>
          </section>
          <section className="card p-5" aria-labelledby="agenda-titulo">
            <h2 id="agenda-titulo" className="text-overline text-ink-2">Agenda e tarefas{eventos.length + tarefas.length ? <span className="font-mono font-medium tracking-normal text-muted"> · {eventos.length + tarefas.length}</span> : null}</h2>
            <ul className="mt-3 space-y-3 text-ui font-normal">
              {eventos.map((e) => (
                <li key={e.id} className="flex items-start gap-2">
                  <IconeEvento kind={e.kind} size={14} className="mt-0.5 text-brand-700" />
                  <span className="min-w-0">
                    <Link href={`/app/agenda?v=dia&d=${diaBR(e.starts_at)}`} className="hover:underline">{e.title}</Link>
                    <span className="mt-0.5 block text-caption text-muted">
                      {(TIPO_EVENTO[e.kind] ?? TIPO_EVENTO.outro).label} · <span className="font-mono tabular-nums">{dmy(diaBR(e.starts_at))}{e.all_day ? "" : ` ${horaBR(e.starts_at)}`}</span>
                    </span>
                  </span>
                </li>
              ))}
              {tarefas.map((t) => (
                <li key={t.id}>
                  <Link href={`/app/board?tab=tarefas&card=t.${t.id}`} className="hover:underline">{t.title}</Link>
                  <span className="mt-0.5 block text-caption tabular text-muted">Tarefa{t.due_date ? <> · <VenceEm iso={t.due_date} hoje={hoje} /></> : " sem data"}</span>
                </li>
              ))}
              {!eventos.length && !tarefas.length && (
                <li className="font-voice text-[0.9375rem]">Nada marcado. Audiências e tarefas ligadas a este processo aparecem aqui.</li>
              )}
            </ul>
            <Link href={`/app/agenda?v=lista&proc=${id}`} className="btn-link mt-2 inline-block text-sm">Ver a agenda deste processo</Link>
          </section>
          {/* O editor acompanha sozinho os dados do servidor (DJEN, IA, "É meu cliente") sem perder o que está sendo digitado. */}
          <ProcessEditor
            key={id}
            id={id}
            dados={dadosFicha}
            origem={origem}
            clients={listaClientes}
            membros={membros}
            userId={user.id}
          />
        </aside>
      </div>
    </div>
  );
}
