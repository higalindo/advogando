import Link from "next/link";
import type { Metadata } from "next";
import { Download, Upload } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { can } from "@/lib/permissions";
import { PageHeader, Empty, dm, dmy, diasAte } from "@/components/app/bits";
import { Lupa, Pasta, Escudo, CaixaEntrada } from "@/components/illustrations";
import { SeloPrazo, Etiqueta, corDaArea, segTrilho, SegLink, SegContagem } from "./visual";
import { NewPanel } from "@/components/app/action";
import { NovoProcessoForm } from "./novo-form";
import { LoteProcessos } from "./lote";
import { AREAS, FASES, areaLabel, faseLabel, iaProcessoLigada } from "./dados";
import { membrosDoEscritorio } from "./membros";
import { ABAS, ORDENS, lerFiltros, aplicarFiltros, type Aba, type FiltrosSP } from "./filtros";

export const metadata: Metadata = { title: "Processos" };
// O cadastro manual busca 30 dias de publicações no DJEN dentro da server action
// (syncProcessoPorNumero: até ~40 s no DJEN + gravação). Folga acima de 60 s.
export const maxDuration = 120;

const POR_PAGINA = 50;

type SP = FiltrosSP & { novo?: string; lote?: string; pag?: string; numero?: string; exportar?: string; cliente?: string; formato?: string };

/** Aviso quando a planilha não sai (a rota /app/processos/exportar volta para cá com ?exportar=). */
const ERRO_EXPORTAR: Record<string, string> = {
  negado: "Sua função não permite baixar a planilha. Fale com um sócio.",
  limite: "Muitas planilhas baixadas nesta hora. Tente de novo mais tarde.",
  falha: "Não foi possível gerar a planilha agora. Tente de novo em instantes.",
};
type Linha = {
  id: string; numero: string; numero_mask: string | null; tribunal: string | null; classe: string | null; orgao: string | null;
  area: string | null; etapa: string | null; status: string; client_name: string | null; responsible_id: string | null;
  prox_fim: string | null; prox_meta: string | null; prox_status: string | null; sugeridos: number; novas: number;
  ultima_mov: string | null; parado_desde: string | null; precisa: boolean; novidade: boolean;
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
  const [countsRes, { data: clients }, escoposRaw, membros, podeExportar, podeImportar, podeCriar] = await Promise.all([
    supabase.rpc("process_counts", { p_office: office.id }),
    verClientes
      ? supabase.from("clients").select("id, name").eq("office_id", office.id).order("name").limit(1000)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    escoposComCalendario(),
    membrosDoEscritorio(supabase, office.id, user.id),
    can(ctx, "dados.exportar"),
    can(ctx, "dados.importar"),
    can(ctx, "processo.criar"),
  ]);
  // ?cliente=: abre o cadastro com o cliente já escolhido (vem da ficha do cliente). Só vale cliente do escritório.
  const clienteInicial = sp.cliente && ((clients ?? []) as { id: string }[]).some((c) => c.id === sp.cliente) ? String(sp.cliente) : "";
  const c0 = (Array.isArray(countsRes.data) ? countsRes.data[0] : countsRes.data) as Record<string, number | string> | null;
  const cont: Contagens = {
    precisam: Number(c0?.precisam ?? 0), novidade: Number(c0?.novidade ?? 0), ativos: Number(c0?.ativos ?? 0),
    encerrados: Number(c0?.encerrados ?? 0), total: Number(c0?.total ?? 0),
  };
  // Sem aba na URL: busca procura em todos; senão abre no que pede atenção (se houver).
  const aba: Aba = f.abaPedida ?? (f.busca ? "todos" : cont.precisam > 0 ? "precisam" : "ativos");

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

  const base = supabase.from("process_overview")
    .select("id, numero, numero_mask, tribunal, classe, orgao, area, etapa, status, client_name, responsible_id, prox_fim, prox_meta, prox_status, sugeridos, novas, ultima_mov, parado_desde, precisa, novidade", { count: "exact" })
    .eq("office_id", office.id);
  const from = (pagina - 1) * POR_PAGINA;
  const res = await aplicarFiltros(base, f, aba).range(from, from + POR_PAGINA - 1);
  // Página além do fim (PGRST103 / 416): não é erro; busca só o total para oferecer voltar.
  const alemDoFim = !!res.error && (res.error.code === "PGRST103" || /range not satisfiable|requested range/i.test(res.error.message ?? ""));
  const contagem = alemDoFim
    ? await aplicarFiltros(supabase.from("process_overview").select("id", { count: "exact" }).eq("office_id", office.id), f, aba).range(0, 0)
    : null;
  const error = alemDoFim ? contagem?.error ?? null : res.error;
  const linhas = (alemDoFim ? [] : res.data ?? []) as Linha[];
  const total = ((alemDoFim ? contagem?.count : res.count) as number | null) ?? 0;
  const ultimaPagina = Math.max(1, Math.ceil(total / POR_PAGINA));
  const nomeResp = new Map(membros.map((m) => [m.id, m.curto]));
  // Andamento mais recente do DataJud por processo (sem a migração do DJEN, fica só a data da publicação).
  const andamentoPorProc = new Map<string, string>();
  if (linhas.length) {
    const { data: andRows, error: andErr } = await supabase.from("processes").select("id, ultimo_andamento_at")
      .eq("office_id", office.id).in("id", linhas.map((l) => l.id));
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
      resp: f.respEu ? "eu" : f.resp || undefined, sem: f.semCliente ? "cliente" : undefined,
      ordem: f.ordem !== "prazo" ? f.ordem : undefined, aba: f.abaPedida ?? undefined,
    };
    const merged = { ...atuais, ...over };
    for (const [k, v] of Object.entries(merged)) if (v) u.set(k, v);
    const s = u.toString();
    return `${caminho}${s ? `?${s}` : ""}`;
  };
  const limpar = params({ q: null, trib: null, area: null, fase: null, resp: null, sem: null, pag: null });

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
          {podeCriar && <Link href="/app/processos?novo=1" className="btn-primary">Cadastrar processo</Link>}
          {podeCriar && <Link href="/app/processos?lote=1" className="btn-ghost">Cadastrar vários</Link>}
          {podeImportar && <Link href="/app/escritorio?parte=importacao" className="btn-ghost">Importar planilha</Link>}
        </> : undefined}>
        Os processos das publicações entram sozinhos. Para os demais, cadastre um a um, cole uma lista ou importe uma planilha.
      </Empty>
    );
    if (aba === "precisam") return (
      <Empty ilustracao={<Escudo size={120} />} title="Nada pedindo você agora." action={<Link href={params({ aba: "ativos" })} className="btn-ghost">Ver os ativos</Link>}>
        Nenhum prazo a confirmar, vencido ou vencendo em 7 dias.
      </Empty>
    );
    if (aba === "novidade") return (
      <Empty ilustracao={<CaixaEntrada size={120} />} title="Tudo lido." action={<Link href="/app/publicacoes" className="btn-ghost">Abrir publicações</Link>}>
        Nenhum processo com publicação nova sem leitura.
      </Empty>
    );
    if (aba === "encerrados") return (
      <Empty ilustracao={<Pasta size={120} />} title="Nenhum processo arquivado.">
        Para arquivar, abra o processo e mude a situação.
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
        </div>
      </PageHeader>
      {sp.exportar && Object.prototype.hasOwnProperty.call(ERRO_EXPORTAR, sp.exportar) && (
        <p role="alert" className="mb-4 rounded-[14px] border border-danger/30 bg-danger-50 px-4 py-3 text-small text-danger-700">{ERRO_EXPORTAR[sp.exportar]}</p>
      )}
      {podeCriar && (
        <div className="mb-4 grid gap-3">
          <NewPanel label="Cadastrar processo" open={!!sp.novo || !!numeroInicial || !!clienteInicial}>
            {/* key: um novo ?numero= na URL (busca geral) recomeça o formulário com esse número */}
            <NovoProcessoForm key={`${numeroInicial || "novo"}:${clienteInicial}`} clienteInicial={clienteInicial} clients={(clients ?? []) as { id: string; name: string }[]} escoposComFeriados={escoposRaw} membros={membros} userId={user.id}
              iaLigada={iaProcessoLigada(office)} numeroInicial={numeroInicial} verClientes={verClientes} />
          </NewPanel>
          <NewPanel label="Cadastrar vários (colar lista)" open={!!sp.lote}>
            <LoteProcessos clients={(clients ?? []) as { id: string; name: string }[]} membros={membros} userId={user.id} />
          </NewPanel>
        </div>
      )}

      <nav className={`mb-4 ${segTrilho}`} aria-label="Visões de processos">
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

      <form className="card mb-3 flex flex-wrap items-end gap-x-3 gap-y-2.5 p-3.5" action="/app/processos" role="search" aria-label="Filtrar processos">
        {f.abaPedida && <input type="hidden" name="aba" value={f.abaPedida} />}
        {f.ordem !== "prazo" && <input type="hidden" name="ordem" value={f.ordem} />}
        <label className="text-small font-medium text-ink-2">Buscar
          <input name="q" type="search" defaultValue={f.busca} className="input mt-1 w-72" placeholder="Número, parte, cliente, classe ou vara" />
        </label>
        <label className="text-small font-medium text-ink-2">Tribunal
          <input name="trib" defaultValue={f.trib} className="input mt-1 w-24 uppercase" placeholder="TJSP" maxLength={20} />
        </label>
        <label className="text-small font-medium text-ink-2">Área
          <select name="area" defaultValue={f.area} className="input mt-1 w-44">
            <option value="">Todas</option>
            {AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="text-small font-medium text-ink-2">Fase
          <select name="fase" defaultValue={f.fase} className="input mt-1 w-44">
            <option value="">Todas</option>
            {FASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="text-small font-medium text-ink-2">Responsável
          <select name="resp" defaultValue={f.respEu ? "eu" : f.resp} className="input mt-1 w-40">
            <option value="">Todos</option>
            <option value="eu">Só os meus</option>
            {membros.filter((m) => m.id !== user.id).map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-canvas px-3.5 text-ui text-ink-2 has-[:checked]:border-brand-100 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-700"><input type="checkbox" name="sem" value="cliente" defaultChecked={f.semCliente} className="accent-[var(--color-brand)]" />Sem cliente</label>
        <button className="btn-ghost">Filtrar</button>
        {f.temFiltro && <Link href={limpar} className="btn-link self-center text-sm">Limpar</Link>}
      </form>
      <nav className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2" aria-label="Ordenar">
        <span className="text-overline text-muted">Ordenar por</span>
        <span className={segTrilho}>
          {ORDENS.filter(([k]) => verClientes || k !== "cliente").map(([k, label]) => (
            <SegLink key={k} href={params({ ordem: k === "prazo" ? null : k, pag: null })} atual={f.ordem === k}>{label}</SegLink>
          ))}
        </span>
      </nav>

      {error ? (
        <Empty ilustracao={<Pasta size={120} />} title="A lista não carregou.">Não foi possível carregar a lista de processos agora. Atualize a página em instantes.</Empty>
      ) : linhas.length ? (
        <div className="card overflow-x-auto">
          <table className="data-table">
            <caption className="sr-only">Processos: {ABAS.find(([k]) => k === aba)?.[1]}</caption>
            <thead>
              <tr>
                <th scope="col" className="pl-4">Processo</th><th scope="col">Cliente</th><th scope="col">Próximo prazo</th>
                <th scope="col">Última movimentação</th><th scope="col" className="text-right">Novas</th><th scope="col">Responsável</th><th scope="col" className="pr-4">Situação</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((p) => {
                const um = ultimaMov(p);
                const parado = um ? -diasAte(um.dia, hoje) : null;
                const info = [p.tribunal, p.classe, areaLabel(p.area)].filter(Boolean).join(" · ");
                return (
                  <tr key={p.id} className="h-11">
                    <td className="pl-4">
                      <Link href={`/app/processos/${p.id}`} className="text-data font-semibold text-ink underline-offset-2 hover:text-brand-700 hover:underline">{p.numero_mask ?? p.numero}</Link>
                      {info && <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-caption text-muted">
                        {p.tribunal && <span className="font-mono">{p.tribunal}</span>}
                        {p.classe && <span>{p.classe}</span>}
                        {p.area && areaLabel(p.area) && <Etiqueta cor={corDaArea(p.area)} className="py-0">{areaLabel(p.area)}</Etiqueta>}
                      </span>}
                    </td>
                    <td className="text-ink">{verClientes && p.client_name ? p.client_name : <span className="text-muted">—</span>}</td>
                    <td className="whitespace-nowrap">
                      {p.prox_fim ? (
                        <>
                          <SeloPrazo iso={p.prox_fim} hoje={hoje} />
                          <span className="mt-1 block text-caption text-muted">
                            {p.prox_status === "sugerido" ? "a confirmar" : "confirmado"}
                            {p.prox_meta && p.prox_meta !== p.prox_fim ? ` · meta ${dm(p.prox_meta)}` : ""}
                          </span>
                        </>
                      ) : <span className="text-muted">—</span>}
                      {p.sugeridos > 1 && <span className="badge mt-1 rounded-md border-warn/40 bg-warn-50 font-mono text-warn-700">{p.sugeridos} a confirmar</span>}
                    </td>
                    <td className="whitespace-nowrap">
                      {um
                        ? <><span className="text-data">{dmy(um.dia)}</span><span className="mt-0.5 block text-caption text-muted">{um.fonte} · {parado !== null && parado <= 0 ? "hoje" : `há ${parado} dia${parado === 1 ? "" : "s"}`}</span></>
                        : <span className="text-muted">sem movimentação</span>}
                    </td>
                    <td className="text-right">{p.novas > 0 ? <span className="badge rounded-full border-info/30 bg-info-50 font-mono text-info">{p.novas}</span> : <span className="text-data text-muted">0</span>}</td>
                    <td className="text-ink-2">{p.responsible_id ? nomeResp.get(p.responsible_id) ?? <span className="text-muted">fora da equipe</span> : <span className="text-muted">—</span>}</td>
                    <td className="pr-4">
                      {STATUS_LABEL[p.status] ?? p.status}
                      {p.etapa && p.etapa !== "conhecimento" && <span className="mt-0.5 block text-caption text-muted">{faseLabel(p.etapa)}</span>}
                    </td>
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
      ) : vazio()}
    </>
  );
}
