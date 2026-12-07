import { corrigirCaixaAlta } from "@/lib/texto-caixa";
import Link from "@/components/link";
import type { Metadata } from "next";
import { Download, Upload, Plus, ArrowUp, ArrowDown, Sparkles } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { can } from "@/lib/permissions";
import { PageHeader, Empty, dm, dmy, diasAte } from "@/components/app/bits";
import { Lupa, Pasta, Escudo, CaixaEntrada } from "@/components/illustrations";
import { SeloPrazo, Etiqueta, corDaArea, segTrilho, SegLink, SegContagem } from "./visual";
import { NovoProcessoForm } from "./novo-form";
import { ModalUrl } from "./modal";
import { SelecaoProcessos, CheckboxLinha, CheckboxTodos, BarraLote } from "./tabela-selecao";
import { LoteProcessos } from "./lote";
import { GuardarLista } from "./voltar-lista";
import { AREAS, FASES, areaLabel, faseLabel, iaProcessoLigada } from "./dados";
import { membrosDoEscritorio } from "./membros";
import { ABAS, ORDENS, lerFiltros, aplicarFiltros, clientesDaBusca, type Aba, type FiltrosSP } from "./filtros";

export const metadata: Metadata = { title: "Processos" };
// O cadastro manual busca 30 dias de publicações no DJEN dentro da server action
// (syncProcessoPorNumero: até ~40 s no DJEN + gravação). Folga acima de 60 s.
export const maxDuration = 120;

const POR_PAGINA = 50;

type SP = FiltrosSP & { de?: string; novo?: string; lote?: string; varios?: string; pag?: string; numero?: string; exportar?: string; cliente?: string; formato?: string };

/** Aviso quando a planilha não sai (a rota /app/processos/exportar volta para cá com ?exportar=). */
const ERRO_EXPORTAR: Record<string, string> = {
  negado: "Sua função não permite baixar a planilha. Fale com um(a) sócio(a).",
  limite: "Muitas planilhas baixadas nesta hora. Tente de novo mais tarde.",
  falha: "Não foi possível gerar a planilha agora. Tente de novo em instantes.",
};
type Linha = {
  id: string; numero: string; numero_mask: string | null; tribunal: string | null; classe: string | null; orgao: string | null;
  area: string | null; etapa: string | null; status: string; client_id: string | null; client_name: string | null; responsible_id: string | null;
  prox_fim: string | null; prox_meta: string | null; prox_status: string | null; sugeridos: number; novas: number;
  ultima_mov: string | null; parado_desde: string | null; precisa: boolean; novidade: boolean;
  titulo?: string | null; resumo_linha?: string | null; resumo_em?: string | null;
};
type Contagens = { precisam: number; novidade: number; ativos: number; encerrados: number; total: number };

const STATUS_LABEL: Record<string, string> = { ativo: "Ativo", suspenso: "Suspenso", arquivado: "Arquivado" };

export default async function Processos({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await requireOffice();
  const { supabase, office, user } = ctx;
  const hoje = hojeBR();
  const f = lerFiltros(sp, user.id);
  const pagina = Math.max(1, Math.min(1000, Math.trunc(Number(sp.pag)) || 1));
  // ?numero=: abre o cadastro já com o número (ex.: número colado na busca geral)
  const numeroInicial = String(sp.numero ?? "").replace(/\D/g, "").slice(0, 20);

  // Sem "cliente.ver" a pessoa não vê nomes de clientes (lista, escolha no cadastro).
  const verClientes = ctx.role === "owner" || ctx.role === "admin" || (await can(ctx, "cliente.ver"));
  // A ordem pelo nome do cliente também revelaria os nomes.
  if (!verClientes && f.ordem === "cliente") f.ordem = "prazo";
  // Sem "pub.ver" o resumo da IA (feito das publicações) não vem para a tela.
  const verPubs = ctx.role === "owner" || ctx.role === "admin" || (await can(ctx, "pub.ver"));
  const [countsRes, { data: clients }, escoposRaw, membros, podeExportar, podeImportar, podeCriar, podeEditar, podeTrocarResp] = await Promise.all([
    supabase.rpc("process_counts", { p_office: office.id }),
    verClientes
      ? supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").limit(1000)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    escoposComCalendario(),
    membrosDoEscritorio(supabase, office.id, user.id),
    can(ctx, "dados.exportar"),
    can(ctx, "dados.importar"),
    can(ctx, "processo.criar"),
    can(ctx, "processo.editar"),
    can(ctx, "processo.responsavel"),
  ]);
  // ?cliente=: abre o cadastro com o cliente já escolhido (vem da ficha do cliente). Só vale cliente do escritório.
  const clienteInicial = sp.cliente && ((clients ?? []) as { id: string }[]).some((c) => c.id === sp.cliente) ? String(sp.cliente) : "";
  const c0 = (Array.isArray(countsRes.data) ? countsRes.data[0] : countsRes.data) as Record<string, number | string> | null;
  const cont: Contagens = {
    precisam: Number(c0?.precisam ?? 0), novidade: Number(c0?.novidade ?? 0), ativos: Number(c0?.ativos ?? 0),
    encerrados: Number(c0?.encerrados ?? 0), total: Number(c0?.total ?? 0),
  };
  // Sem aba na URL: busca procura em todos; senão abre em "Todos os ativos".
  const aba: Aba = f.abaPedida ?? (f.busca ? "todos" : "ativos");

  /**
   * Escopos (tribunais) com feriados/suspensões futuros cadastrados, para o selo do formulário.
   * A tabela tem uma linha por dia e tribunal: pagina pelos feriados de hoje em diante, no máximo 8 páginas.
   */
  async function escoposComCalendario() {
    const rows: { scope: string }[] = [];
    for (let page = 0; page < 8; page++) {
      const { data, error } = await supabase.from("holidays").select("scope").neq("scope", "NACIONAL").gte("day", hoje)
        .order("scope").order("day").range(page * 1000, page * 1000 + 999);
      if (error || !data) break;
      rows.push(...(data as { scope: string }[]));
      if (data.length < 1000) break;
    }
    return [...new Set(rows.map((h) => h.scope))];
  }

  const COLS_BASE = "id, numero, numero_mask, tribunal, classe, orgao, area, etapa, status, client_id, client_name, responsible_id, prox_fim, prox_meta, prox_status, sugeridos, novas, ultima_mov, parado_desde, precisa, novidade";
  const from = (pagina - 1) * POR_PAGINA;
  // Visão antiga (migração 20261210000500_1 pendente, sem título/resumo/encerrado): repete com as colunas de antes.
  let legado = false;
  // CPF/CNPJ do cliente: casa pelos clientes que a pessoa pode ver (não fica em search_text).
  const cli = { verClientes, clienteIds: await clientesDaBusca(supabase, office.id, f, verClientes) };
  const consulta = () => aplicarFiltros(supabase.from("process_overview")
    .select(legado ? COLS_BASE : `${COLS_BASE}, titulo${verPubs ? ", resumo_linha, resumo_em" : ""}`, { count: "exact" })
    .eq("office_id", office.id), f, aba, legado, cli).range(from, from + POR_PAGINA - 1);
  let res = await consulta();
  const ehAlemDoFim = (e: { code?: string; message?: string } | null) => !!e && (e.code === "PGRST103" || /range not satisfiable|requested range/i.test(e.message ?? ""));
  if (res.error && !ehAlemDoFim(res.error)) { legado = true; res = await consulta(); }
  // Página além do fim (PGRST103 / 416): não é erro; busca só o total para oferecer voltar.
  const alemDoFim = ehAlemDoFim(res.error);
  const contagem = alemDoFim
    ? await aplicarFiltros(supabase.from("process_overview").select("id", { count: "exact" }).eq("office_id", office.id), f, aba, legado, cli).range(0, 0)
    : null;
  const error = alemDoFim ? contagem?.error ?? null : res.error;
  const linhas = (alemDoFim ? [] : res.data ?? []) as Linha[];
  const total = ((alemDoFim ? contagem?.count : res.count) as number | null) ?? 0;
  const ultimaPagina = Math.max(1, Math.ceil(total / POR_PAGINA));
  const nomeResp = new Map(membros.map((m) => [m.id, m.curto]));
  // Andamento mais recente do DataJud por processo (sem a migração do DJEN, fica só a data da publicação).
  const andamentoPorProc = new Map<string, string>();
  // Título do próximo prazo de cada processo (só apresentação): o prazo em aberto que bate com a data, a situação
  // e a meta que a visão escolheu. Sem linha que bata nos três, a coluna fica sem título (nunca o de outro prazo).
  // Em erro, a coluna fica só com o selo, como antes.
  const tituloPrazoPorProc = new Map<string, string>();
  if (linhas.length) {
    const idsPagina = linhas.map((l) => l.id);
    const comPrazo = linhas.filter((l) => l.prox_fim).map((l) => l.id);
    const [{ data: andRows, error: andErr }, prazosRes] = await Promise.all([
      supabase.from("processes").select("id, ultimo_andamento_at").eq("office_id", office.id).in("id", idsPagina),
      comPrazo.length
        ? supabase.from("deadlines").select("process_id, title, data_fim, status, meta_interna").eq("office_id", office.id).in("process_id", comPrazo)
            .in("status", ["sugerido", "confirmado"]).is("done_at", null).order("data_fim", { ascending: true, nullsFirst: false }).limit(1000)
        : Promise.resolve({ data: [] as { process_id: string | null; title: string; data_fim: string | null; status: string | null; meta_interna: string | null }[], error: null }),
    ]);
    const linhaPorId = new Map(linhas.map((l) => [l.id, l] as const));
    if (!prazosRes.error) for (const d of (prazosRes.data ?? []) as { process_id: string | null; title: string | null; data_fim: string | null; status: string | null; meta_interna: string | null }[]) {
      const l = d.process_id ? linhaPorId.get(d.process_id) : undefined;
      if (!l || !d.title || tituloPrazoPorProc.has(l.id)) continue;
      if (d.data_fim === l.prox_fim && d.status === l.prox_status && (d.meta_interna ?? null) === (l.prox_meta ?? null)) tituloPrazoPorProc.set(l.id, d.title);
    }
    if (!andErr) for (const x of (andRows ?? []) as { id: string; ultimo_andamento_at: string | null }[]) {
      if (x.ultimo_andamento_at) andamentoPorProc.set(x.id, new Date(x.ultimo_andamento_at).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }));
    }
  }
  /** Última movimentação: a mais recente entre publicação do DJEN e andamento do DataJud. */
  const ultimaMov = (p: Linha) => {
    const and = andamentoPorProc.get(p.id) ?? null;
    if (and && (!p.ultima_mov || and > p.ultima_mov)) return { dia: and, fonte: "andamento" as const };
    return p.ultima_mov ? { dia: p.ultima_mov, fonte: "publicação" as const } : null;
  };

  const params = (over: Partial<Record<keyof SP, string | null>>, caminho = "/app/processos") => {
    const u = new URLSearchParams();
    const atuais: Partial<Record<keyof SP, string>> = {
      q: f.busca || undefined, trib: f.trib || undefined, area: f.area || undefined, fase: f.fase || undefined,
      resp: f.respEu ? "eu" : f.resp || undefined, sem: f.semCliente ? "cliente" : undefined, parado: f.parado ? String(f.parado) : undefined,
      ordem: f.ordem !== "prazo" ? f.ordem : undefined, dir: f.desc ? "desc" : undefined, aba: f.abaPedida ?? undefined,
    };
    const merged = { ...atuais, ...over };
    for (const [k, v] of Object.entries(merged)) if (v) u.set(k, v);
    const s = u.toString();
    return `${caminho}${s ? `?${s}` : ""}`;
  };
  const limpar = params({ q: null, trib: null, area: null, fase: null, resp: null, sem: null, parado: null, pag: null });

  /** Cabeçalho ordenável: clicar ordena pela coluna; de novo, inverte. */
  const cabecalho = (ordem: "processo" | "prazo", rotulo: string) => {
    const atual = f.ordem === ordem;
    const href = params({ ordem: ordem === "prazo" ? null : ordem, dir: atual && !f.desc ? "desc" : null, pag: null });
    const Seta = atual && f.desc ? ArrowDown : ArrowUp;
    return (
      <Link href={href} scroll={false} className="inline-flex items-center gap-1 hover:text-ink" title={`Ordenar por ${rotulo.toLowerCase()}`}>
        {rotulo}<Seta size={12} aria-hidden className={atual ? "text-brand-700" : "opacity-30"} />
      </Link>
    );
  };
  const ordemAria = (ordem: "processo" | "prazo") => (f.ordem === ordem ? (f.desc ? "descending" : "ascending") : undefined);
  /** "hoje", "ontem" ou "dd/mm" (para o resumo da IA na coluna Acompanhamento). */
  const quando = (ts: string) => {
    const dia = new Date(ts).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const d = -diasAte(dia, hoje);
    return d <= 0 ? "hoje" : d === 1 ? "ontem" : dm(dia);
  };

  /** Próximo prazo (selo + situação), usado na coluna da tabela e no cartão do celular. */
  const blocoPrazo = (p: Linha) => {
    // Só há título quando o prazo lido é o mesmo da visão (mesma data, situação e meta).
    const tituloPrazo = tituloPrazoPorProc.get(p.id) ?? null;
    return (
    <>
      {p.prox_fim ? (
        <>
          <SeloPrazo iso={p.prox_fim} hoje={hoje} />
          {tituloPrazo && <span className="mt-1 line-clamp-1 max-w-64 whitespace-normal text-caption text-ink-2 [overflow-wrap:anywhere]" title={tituloPrazo}>{tituloPrazo}</span>}
          <span className="mt-1 block text-caption text-muted">
            {p.prox_status === "sugerido" ? "a confirmar" : "confirmado"}
            {p.prox_meta && p.prox_meta !== p.prox_fim ? ` · meta ${dm(p.prox_meta)}` : ""}
          </span>
        </>
      ) : <span className="text-small text-muted">sem prazo em aberto</span>}
      {p.sugeridos > 1 && <span className="badge mt-1 rounded-md border-warn/40 bg-warn-50 font-mono text-warn-700">{p.sugeridos} a confirmar</span>}
    </>
    );
  };
  /** Cliente da linha: link para a ficha só para quem vê clientes (mesma regra do nome). */
  const clienteDaLinha = (p: Linha, vazio: string) =>
    verClientes && p.client_name
      ? (p.client_id
        ? <Link href={`/app/clientes/${p.client_id}`} className="text-ink underline-offset-2 hover:text-brand-700 hover:underline max-md:inline-flex max-md:min-h-10 max-md:items-center">{p.client_name}</Link>
        : <span className="text-ink">{p.client_name}</span>)
      : <span className="text-muted">{vazio}</span>;

  /** Estado vazio de cada situação: desenho de traço, título curto em serifa, uma frase e a ação. */
  const vazio = () => {
    if (pagina > 1) return (
      <Empty ilustracao={<Lupa size={120} />} title="Esta página não existe."
        action={<>
          {total > 0 && <Link href={params({ pag: ultimaPagina > 1 ? String(ultimaPagina) : null })} className="btn-primary">Ir para a última página</Link>}
          <Link href={params({ pag: null })} className="btn-ghost">Ir para a primeira</Link>
        </>}>
        {total ? `A lista tem ${ultimaPagina} página${ultimaPagina === 1 ? "" : "s"}.` : "A lista está vazia."}
      </Empty>
    );
    if (f.temFiltro) return (
      <Empty ilustracao={<Lupa size={120} />} title="Nenhum processo com esses filtros." action={<Link href={limpar} className="btn-ghost">Limpar filtros</Link>}>
        Confira a grafia do número ou da parte, ou amplie a busca.
      </Empty>
    );
    if (!cont.total) return (
      <Empty ilustracao={<Pasta size={132} />} title="Nenhum processo ainda."
        action={(podeCriar || podeImportar) ? <>
          {podeCriar && <Link href="/app/processos?novo=1" className="btn-primary">Novo processo</Link>}
          {podeCriar && <Link href="/app/processos?varios=1" className="btn-ghost">Cadastrar vários</Link>}
          {podeImportar && <Link href="/app/escritorio?parte=importacao" className="btn-ghost">Importar planilha</Link>}
          {podeCriar && <Link href="/app/processos/carteira" className="btn-ghost">Trazer pela OAB</Link>}
        </> : undefined}>
        Os processos das publicações entram sozinhos. Para os demais, cadastre um a um, cole uma lista ou importe uma planilha.
      </Empty>
    );
    if (aba === "precisam") return (
      <Empty ilustracao={<Escudo size={120} />} title="Nada pedindo você agora." action={<Link href={params({ aba: "ativos" })} className="btn-ghost">Todos os ativos</Link>}>
        Nenhum prazo a confirmar, vencido ou vencendo em 7 dias.
      </Empty>
    );
    if (aba === "novidade") return (
      <Empty ilustracao={<CaixaEntrada size={120} />} title="Sem novidade desde a sua última visita."
        action={<><Link href={params({ aba: "ativos" })} className="btn-ghost">Todos os ativos</Link><Link href="/app/publicacoes" className="btn-link self-center">Abrir publicações</Link></>}>
        Entram aqui os processos com publicação nova, andamento do tribunal ou anotação de alguém da equipe.
      </Empty>
    );
    if (aba === "encerrados") return (
      <Empty ilustracao={<Pasta size={120} />} title="Nenhum processo encerrado." action={<Link href={params({ aba: "ativos" })} className="btn-ghost">Todos os ativos</Link>}>
        Quando um processo for arquivado ou passar para a fase Encerrado, ele sai dos ativos e fica guardado aqui.
      </Empty>
    );
    return (
      <Empty ilustracao={<Pasta size={120} />} title="Nenhum processo aqui." action={<Link href={params({ aba: "todos" })} className="btn-ghost">Ver todos</Link>}>
        Tente outra visão da lista.
      </Empty>
    );
  };

  return (
    <>
      <PageHeader title="Processos"
        overline={<>Carteira <span className="font-mono font-medium tracking-normal">· {cont.ativos} {cont.ativos === 1 ? "ativo" : "ativos"}</span></>}
        sub={<>As publicações do DJEN entram e se ligam sozinhas pelo número. <span className="font-voice">Aqui fica o que pede atenção.</span></>}>
        <div className="flex flex-wrap gap-2">
          {podeExportar && cont.total > 0 && (
            <>
              <a href={params({ aba }, "/app/processos/exportar")} className="btn-ghost inline-flex items-center gap-1.5"
                title="Lista com os filtros atuais, em CSV">
                <Download size={14} aria-hidden />Baixar CSV
              </a>
              <a href={params({ aba, formato: "xlsx" }, "/app/processos/exportar")} className="btn-ghost inline-flex items-center gap-1.5"
                title="Lista com os filtros atuais, em Excel (.xlsx)">
                <Download size={14} aria-hidden />Baixar Excel
              </a>
            </>
          )}
          {podeImportar && (
            <Link href="/app/escritorio?parte=importacao" className="btn-ghost inline-flex items-center gap-1.5">
              <Upload size={14} aria-hidden />Importar
            </Link>
          )}
          {podeCriar && (
            <Link href="/app/processos/carteira" className="btn-ghost inline-flex items-center gap-1.5" title="Processos das publicações do DJEN da OAB nos últimos 90 dias">
              <Download size={14} aria-hidden />Trazer pela OAB
            </Link>
          )}
          {podeCriar && (
            <>
              <Link href={params({ varios: "1" })} scroll={false} className="btn-ghost inline-flex items-center gap-1.5"><Plus size={14} aria-hidden />Cadastrar vários</Link>
              <Link href={params({ novo: "1" })} scroll={false} className="btn-primary inline-flex items-center gap-1.5"><Plus size={14} aria-hidden />Novo processo</Link>
            </>
          )}
        </div>
      </PageHeader>
      {sp.exportar && Object.prototype.hasOwnProperty.call(ERRO_EXPORTAR, sp.exportar) && (
        <p role="alert" className="mb-4 rounded-[14px] border border-danger/30 bg-danger-50 px-4 py-3 text-small text-danger-700">{ERRO_EXPORTAR[sp.exportar]}</p>
      )}
      {podeCriar && (
        <>
          {/* ?novo=1 (também ?numero= e ?cliente=, vindos da busca geral e da ficha do cliente) e ?varios=1 (ou ?lote=1) abrem os modais */}
          <ModalUrl params={["novo", "numero", "cliente"]} limpar={["de"]} titulo="Novo processo" largo
            sub={<>Digite o número: trazemos do DJEN o que estiver publicado e você confere. <span className="font-voice">Ou preencha à mão.</span></>}>
            {/* key: um novo ?numero= na URL (busca geral) recomeça o formulário com esse número */}
            <NovoProcessoForm key={`${numeroInicial || "novo"}:${clienteInicial}`} clienteInicial={clienteInicial} clients={(clients ?? []) as { id: string; name: string }[]} escoposComFeriados={escoposRaw} membros={membros} userId={user.id}
              iaLigada={iaProcessoLigada(office)} numeroInicial={numeroInicial} verClientes={verClientes} consultarAoAbrir={sp.de === "extensao"} />
          </ModalUrl>
          <ModalUrl params={["varios", "lote"]} titulo="Cadastrar vários processos" largo
            sub="Cole os números como vierem: conferimos cada um e cadastramos todos de uma vez.">
            <LoteProcessos clients={(clients ?? []) as { id: string; name: string }[]} membros={membros} userId={user.id} />
          </ModalUrl>
        </>
      )}

      {/* A ficha do processo usa este endereço no link "Processos": volta com os mesmos filtros, ordem e página. */}
      <GuardarLista destino={params({ pag: pagina > 1 ? String(pagina) : null })} dono={`${user.id}:${office.id}`} />

      <nav className={`mb-4 ${segTrilho}`} data-abas="pilula" aria-label="Visões de processos">
        {ABAS.map(([k, label]) => {
          const n = k === "precisam" ? cont.precisam : k === "novidade" ? cont.novidade : k === "ativos" ? cont.ativos : k === "encerrados" ? cont.encerrados : cont.total;
          return (
            <SegLink key={k} href={params({ aba: k, pag: null })} atual={aba === k}>
              {label}
              <SegContagem n={n} alerta={k === "precisam" && n > 0} rotulo={`${n} processo${n === 1 ? "" : "s"}`} />
            </SegLink>
          );
        })}
      </nav>

      <form className="card mb-3 p-4" action="/processos" role="search" aria-label="Filtrar processos">
        {f.abaPedida && <input type="hidden" name="aba" value={f.abaPedida} />}
        {f.ordem !== "prazo" && <input type="hidden" name="ordem" value={f.ordem} />}
        {f.desc && <input type="hidden" name="dir" value="desc" />}
        {/* Rótulo em cima de cada campo, em grade: 1 coluna no celular, 2 no tablet, busca larga + 4 campos no desktop. */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,0.8fr)_repeat(3,minmax(0,1fr))]">
        <label className="flex min-w-0 flex-col gap-1.5 text-small font-medium text-ink-2 sm:col-span-2 lg:col-span-1">Buscar
          <input name="q" type="search" defaultValue={f.busca} className="input w-full" placeholder="Número, parte, cliente, CPF ou classe" />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-small font-medium text-ink-2">Tribunal
          <input name="trib" defaultValue={f.trib} className="input w-full uppercase" placeholder="TJSP" maxLength={20} />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-small font-medium text-ink-2">Área
          <select name="area" defaultValue={f.area} className="input w-full">
            <option value="">Todas</option>
            {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-small font-medium text-ink-2">Fase
          <select name="fase" defaultValue={f.fase} className="input w-full">
            <option value="">Todas</option>
            {FASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-small font-medium text-ink-2">Responsável
          <select name="resp" defaultValue={f.respEu ? "eu" : f.resp} className="input w-full">
            <option value="">Todos</option>
            <option value="eu">Só os meus</option>
            {membros.filter((m) => m.id !== user.id).map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
        </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
        <label className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-canvas px-3.5 text-ui text-ink-2 has-[:checked]:border-brand-100 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-700"><input type="checkbox" name="sem" value="cliente" defaultChecked={f.semCliente} className="accent-[var(--color-brand)]" />Sem cliente</label>
        {/* Link do aviso semanal de processo parado (?parado=N): desmarque para ver todos */}
        {f.parado && <label className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-canvas px-3.5 text-ui text-ink-2 has-[:checked]:border-brand-100 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-700"><input type="checkbox" name="parado" value={f.parado} defaultChecked className="accent-[var(--color-brand)]" />Parados há {f.parado}+ dias</label>}
        <div className="ml-auto flex items-center gap-3">
          {f.temFiltro && <Link href={limpar} className="btn-link text-sm">Limpar</Link>}
          <button className="btn-primary">Filtrar</button>
        </div>
        </div>
      </form>
      <nav className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2" aria-label="Ordenar">
        <span className="text-overline text-muted">Ordenar por</span>
        <span className={segTrilho} data-abas="pilula">
          {ORDENS.filter(([k]) => verClientes || k !== "cliente").map(([k, label]) => (
            <SegLink key={k} href={params({ ordem: k === "prazo" ? null : k, dir: null, pag: null })} atual={f.ordem === k}>{label}</SegLink>
          ))}
        </span>
      </nav>

      {error ? (
        <Empty ilustracao={<Pasta size={120} />} title="A lista não carregou.">Não foi possível carregar a lista de processos agora. Atualize a página em instantes.</Empty>
      ) : linhas.length ? (
        <SelecaoProcessos chave={`${aba}|${pagina}|${f.busca}|${f.trib}|${f.area}|${f.fase}|${f.resp}|${f.semCliente}|${f.ordem}|${f.desc}`}>
          <BarraLote membros={membros} userId={user.id} podeEditar={podeEditar} podeTrocarResponsavel={podeTrocarResp} />
          <p className="mb-2 text-small text-muted" aria-live="polite"><span className="font-mono tabular-nums text-ink-2">{total}</span> processo{total === 1 ? "" : "s"}</p>
          <div className="card relative overflow-x-auto">
            {/* Celular (< md): um cartão por processo no lugar da tabela. */}
            <label className="flex min-h-10 cursor-pointer items-center gap-2.5 border-b border-line px-4 py-1 text-small text-ink-2 md:hidden">
              <CheckboxTodos ids={linhas.map((p) => p.id)} /><span>Marcar todos</span>
            </label>
            <ul className="divide-y divide-line md:hidden" aria-label={`Processos: ${ABAS.find(([k]) => k === aba)?.[1] ?? ""}`}>
              {linhas.map((p) => {
                const numero = p.numero_mask ?? p.numero;
                const resp = p.responsible_id ? nomeResp.get(p.responsible_id) ?? "fora da equipe" : null;
                return (
                  <li key={p.id} className="flex gap-1 px-4 py-3.5">
                    <label className="-ml-3 grid size-10 shrink-0 cursor-pointer place-items-center"><CheckboxLinha id={p.id} rotulo={p.titulo ?? numero} /></label>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <Link href={`/app/processos/${p.id}`} className="inline-flex min-h-10 min-w-0 items-center break-words text-ui font-semibold text-ink underline-offset-2 hover:text-brand-700 hover:underline [overflow-wrap:anywhere]">{p.titulo ?? numero}</Link>
                        {p.novas > 0 && (
                          <span className="badge shrink-0 rounded-full border-info/30 bg-info-50 font-mono text-info" title="Publicações novas">
                            {p.novas}<span className="sr-only"> publicaç{p.novas === 1 ? "ão nova" : "ões novas"}</span>
                          </span>
                        )}
                      </div>
                      {p.titulo && <span className="mt-0.5 block break-all font-mono text-caption text-ink-2">{numero}</span>}
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-small text-ink-2">
                        {clienteDaLinha(p, "Sem cliente")}
                        {p.tribunal && <span className="text-muted">· <span className="font-mono">{p.tribunal}</span></span>}
                      </p>
                      <div className="mt-2">{blocoPrazo(p)}</div>
                      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                        {p.area && areaLabel(p.area) && <Etiqueta cor={corDaArea(p.area)} className="py-0">{areaLabel(p.area)}</Etiqueta>}
                        {p.etapa && <span>{faseLabel(p.etapa)}</span>}
                        {resp && <span>Resp.: <span className="text-ink-2">{resp}</span></span>}
                        <span>{STATUS_LABEL[p.status] ?? p.status}</span>
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <table className="data-table hidden md:table">
              <caption className="sr-only">Processos: {ABAS.find(([k]) => k === aba)?.[1]}</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-10 pl-4"><CheckboxTodos ids={linhas.map((p) => p.id)} /></th>
                  <th scope="col" aria-sort={ordemAria("processo")}>{cabecalho("processo", "Processo")}</th>
                  <th scope="col">Cliente</th>
                  <th scope="col">Acompanhamento</th>
                  <th scope="col" aria-sort={ordemAria("prazo")}>{cabecalho("prazo", "Próximo prazo")}</th>
                  <th scope="col" className="text-right">Novas</th><th scope="col" className="pr-4">Responsável</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((p) => {
                  const um = ultimaMov(p);
                  const parado = um ? -diasAte(um.dia, hoje) : null;
                  const numero = p.numero_mask ?? p.numero;
                  const sub = [areaLabel(p.area), p.etapa ? faseLabel(p.etapa)?.toLowerCase() : null].filter(Boolean).join(", ");
                  const foraDoAtivo = p.status !== "ativo";
                  return (
                    <tr key={p.id} className="h-11">
                      <td className="pl-4"><CheckboxLinha id={p.id} rotulo={p.titulo ?? numero} /></td>
                      <td className="min-w-56">
                        <Link href={`/app/processos/${p.id}`} className="text-ui font-semibold text-ink underline-offset-2 hover:text-brand-700 hover:underline">{p.titulo ?? numero}</Link>
                        {p.titulo && <span className="mt-0.5 block font-mono text-caption text-ink-2">{numero}</span>}
                        {/* Tribunal e vara numa linha da própria célula (antes, coluna à parte). */}
                        {(p.tribunal || p.orgao) && (
                          <span className="mt-0.5 block max-w-72 truncate text-caption text-muted" title={p.orgao ?? undefined}>
                            {p.tribunal && <span className="font-mono text-ink-2">{p.tribunal}</span>}
                            {p.tribunal && p.orgao && " · "}
                            {p.orgao}
                          </span>
                        )}
                        {(sub || foraDoAtivo) && <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-caption text-muted">
                          {p.area && areaLabel(p.area) && <Etiqueta cor={corDaArea(p.area)} className="py-0">{areaLabel(p.area)}</Etiqueta>}
                          {p.etapa && <span>{faseLabel(p.etapa)}</span>}
                          {p.classe && <span className="hidden xl:inline">· {corrigirCaixaAlta(p.classe)}</span>}
                          {/* Situação só aparece quando foge do normal: "Ativo" em toda linha era ruído. */}
                          {foraDoAtivo && <span className="badge rounded-md border-line bg-sunken py-0 text-ink-2"><span className="sr-only">Situação: </span>{STATUS_LABEL[p.status] ?? p.status}</span>}
                        </span>}
                      </td>
                      <td className="text-ink">{clienteDaLinha(p, "—")}</td>
                      <td className="min-w-56 max-w-80">
                        {verPubs && p.resumo_linha ? (
                          <span className="block text-small text-ink-2">
                            <span className="inline-flex items-center gap-1 text-caption text-brand-700"><Sparkles size={11} aria-hidden />Resumo da IA{p.resumo_em ? ` · ${quando(p.resumo_em)}` : ""}:</span>{" "}
                            <span className="line-clamp-2">{p.resumo_linha}</span>
                          </span>
                        ) : um
                          ? <><span className="text-data">{dmy(um.dia)}</span><span className="mt-0.5 block text-caption text-muted">{um.fonte} · {parado !== null && parado <= 0 ? "hoje" : `há ${parado} dia${parado === 1 ? "" : "s"}`}</span></>
                          : <span className="text-muted">sem movimentação</span>}
                      </td>
                      <td className="whitespace-nowrap">{blocoPrazo(p)}</td>
                      <td className="text-right">{p.novas > 0 ? <span className="badge rounded-full border-info/30 bg-info-50 font-mono text-info">{p.novas}</span> : <span className="text-data text-muted">0</span>}</td>
                      <td className="pr-4 text-ink-2">{p.responsible_id ? nomeResp.get(p.responsible_id) ?? <span className="text-muted">fora da equipe</span> : <span className="text-muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas/40 px-4 py-3 text-small">
              <span className="text-muted" aria-live="polite">Mostrando <span className="font-mono tabular-nums text-ink-2">{from + 1}–{from + linhas.length}</span> de <span className="font-mono tabular-nums text-ink-2">{total}</span></span>
              {total > POR_PAGINA && (
                <span className="flex gap-2">
                  {pagina > 1 && <Link href={params({ pag: pagina - 1 > 1 ? String(pagina - 1) : null })} className="btn-ghost" rel="prev">Anterior</Link>}
                  {from + linhas.length < total && <Link href={params({ pag: String(pagina + 1) })} className="btn-ghost" rel="next">Próxima</Link>}
                </span>
              )}
            </div>
          </div>
        </SelecaoProcessos>
      ) : vazio()}
    </>
  );
}
