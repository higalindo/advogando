"use client";
/**
 * Tela "Publicações" da demonstração: caixa de publicações em abas (Para ler, A confirmar, Leia e decida, Lidas,
 * Todas), com busca, filtros e ordem, e o detalhe de cada publicação (providência sugerida, prazo com a conta,
 * audiência sugerida, resumo da IA, texto integral e origem).
 *
 * Celular (base): a lista ocupa a tela; ao abrir uma publicação, o detalhe toma o lugar da lista.
 * Computador (@3xl/demo:): lista inteira sem seleção; com uma publicação aberta, lista estreita à esquerda e
 * detalhe à direita (mestre-detalhe, como no painel).
 *
 * O item aberto é `rota.id` (ir({ tela: "publicacoes", id })). Aba, busca e filtros são estado local.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft, CalendarDays, Check, ChevronLeft, ChevronRight, ClipboardPaste, Clock, FileText, Inbox, ListPlus, MapPin,
  Scale, Search, SearchX, Sparkles, Trash2, X,
} from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  Abas, Avatar, CabecalhoDaTela, Cnj, Dialogo, EstadoVazio, Etiqueta, SeloDoPrazo, clienteDe, dataCompleta, dataComSemana,
  dataCurta, dataRelativa, diaDaSemana, diasUteisAte, eventoDe, horaCurta, pessoaDe, prazoDe, processoDe, publicacaoDe,
  publicacoesDoProcesso, semAcento, situacaoDoPrazo, tituloDoProcesso, type CorDaEtiqueta,
} from "@/components/demo/pecas";
import {
  ROTULO_DA_CATEGORIA, ROTULO_DA_URGENCIA, ROTULO_DO_TIPO_DE_EVENTO,
  type CategoriaDaPublicacao, type DadosDemo, type Evento, type Prazo, type Publicacao, type TomDePrazo, type Urgencia,
  AVISO_SO_NA_CONTA,
} from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

type AbaId = "novas" | "confirmar" | "decidir" | "lidas" | "todas";
const ABAS: readonly { id: AbaId; rotulo: string }[] = [
  { id: "novas", rotulo: "Para ler" },
  { id: "confirmar", rotulo: "A confirmar" },
  { id: "decidir", rotulo: "Leia e decida" },
  { id: "lidas", rotulo: "Lidas" },
  { id: "todas", rotulo: "Todas" },
];
const ehAba = (v: string | undefined): v is AbaId => ABAS.some((a) => a.id === v);

type Ordem = "recentes" | "fatal" | "tribunal";
const ORDENS: readonly { id: Ordem; rotulo: string }[] = [
  { id: "recentes", rotulo: "Mais recentes" },
  { id: "fatal", rotulo: "Data fatal mais próxima" },
  { id: "tribunal", rotulo: "Tribunal" },
];
const ordemPadrao = (aba: AbaId): Ordem => (aba === "confirmar" ? "fatal" : "recentes");

const COR_DA_CATEGORIA: Record<CategoriaDaPublicacao, CorDaEtiqueta> = {
  prazo: "amber", sentenca: "rose", decisao: "sky", despacho: "stone", acordao: "violet", pauta: "teal", ciencia: "stone",
};
const COR_DA_URGENCIA: Record<Urgencia, CorDaEtiqueta> = { alta: "danger", media: "warn", baixa: "stone" };
const TOM_DO_TEXTO: Record<TomDePrazo, string> = { critical: "font-semibold text-danger", soon: "font-semibold text-warn", ok: "text-brand-700" };

const VAZIO: Record<AbaId, { titulo: string; texto: string }> = {
  novas: { titulo: "Nenhuma publicação para ler. Bom trabalho.", texto: "As novas chegam sozinhas do DJEN todos os dias." },
  confirmar: { titulo: "Nenhum prazo a confirmar.", texto: "Ao confirmar o prazo de uma publicação, ele vai para a Agenda." },
  decidir: { titulo: "Nada para ler e decidir", texto: "Publicações sem prazo identificado aparecem aqui quando chegam." },
  lidas: { titulo: "Nenhuma publicação lida na caixa", texto: "As que você marcar como lidas ficam aqui." },
  todas: { titulo: "Caixa vazia", texto: "Nenhuma publicação aberta. As novas chegam sozinhas do DJEN todos os dias." },
};

/** O que a publicação pede: prazo e audiência ligados a ela, se algo aguarda confirmação e a data que manda na ordem. */
type Leitura = { prazo?: Prazo; evento?: Evento; pendente: boolean; dataFatal?: string };
function lerPublicacao(dados: DadosDemo, pub: Publicacao): Leitura {
  const prazo = prazoDe(dados, pub.prazoId);
  const evento = eventoDe(dados, pub.eventoId);
  const pendente = prazo?.status === "sugerido" || evento?.status === "sugerido";
  const dataFatal = prazo && prazo.status !== "concluido" ? prazo.dataFatal : !prazo && evento ? evento.data : undefined;
  return { prazo, evento, pendente, dataFatal };
}

function naAba(aba: AbaId, pub: Publicacao, l: Leitura): boolean {
  switch (aba) {
    case "novas": return !pub.lida;
    case "confirmar": return l.pendente;
    // Mesmo critério de "Para ler e decidir" no Hoje (seletor publicacoesParaDecidir): não lida e sem prazo em andamento.
    case "decidir": return !pub.lida && !(l.prazo && l.prazo.status !== "concluido");
    case "lidas": return pub.lida;
    case "todas": return true;
  }
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

export function TelaPublicacoes() {
  const { dados, rota, ir, avisar, marcarPublicacaoLida } = useDemo();
  const aberta = rota.id ? publicacaoDe(dados, rota.id) : undefined;
  const detalheAberto = !!rota.id;

  // Quem chega de outra tela com uma publicação já lida cai em "Todas", para ela aparecer na lista ao lado.
  const [aba, setAba] = useState<AbaId>(() => (ehAba(rota.aba) ? rota.aba : aberta && aberta.lida ? "todas" : "novas"));
  const [consulta, setConsulta] = useState("");
  const [tribunal, setTribunal] = useState("");
  const [categoria, setCategoria] = useState<CategoriaDaPublicacao | "">("");
  const [ordemEscolhida, setOrdemEscolhida] = useState<Ordem | "">("");
  const ordem: Ordem = ordemEscolhida || ordemPadrao(aba);
  const idBusca = useId();

  // Outra tela pode pedir uma aba pela rota: ir({ tela: "publicacoes", aba: "confirmar" }).
  useEffect(() => { if (ehAba(rota.aba)) setAba(rota.aba); }, [rota.aba]);

  // Ao abrir ou trocar de publicação, a área rolável volta ao topo (senão o detalhe abre no meio da página).
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rota.id) return;
    const area = raiz.current?.closest<HTMLElement>("[data-demo-conteudo]");
    if (area) area.scrollTop = 0;
  }, [rota.id]);

  const tribunais = useMemo(() => [...new Set(dados.publicacoes.map((p) => p.tribunal))].sort((a, b) => a.localeCompare(b, "pt-BR")), [dados.publicacoes]);
  const categorias = useMemo(
    () => (Object.keys(ROTULO_DA_CATEGORIA) as CategoriaDaPublicacao[]).filter((c) => dados.publicacoes.some((p) => p.categoria === c)),
    [dados.publicacoes],
  );

  // Busca e filtros valem para todas as abas; as contagens das abas já saem filtradas.
  const filtradas = useMemo(() => {
    const termo = semAcento(consulta.trim());
    const digitos = /^[\d.\-\s]+$/.test(termo) ? termo.replace(/\D/g, "") : "";
    return dados.publicacoes
      .filter((p) => (!tribunal || p.tribunal === tribunal) && (!categoria || p.categoria === categoria))
      .filter((p) => {
        if (!termo) return true;
        const processo = processoDe(dados, p.processoId);
        if (digitos) return !!processo && processo.cnj.replace(/\D/g, "").includes(digitos);
        const cliente = clienteDe(dados, processo?.clienteId);
        const onde = [p.titulo, p.resumo, p.tribunal, p.orgao, ROTULO_DA_CATEGORIA[p.categoria], processo?.cnj, processo?.autor, processo?.reu, cliente?.nome];
        return semAcento(onde.filter(Boolean).join(" ")).includes(termo);
      })
      .map((pub) => ({ pub, leitura: lerPublicacao(dados, pub) }));
  }, [dados, consulta, tribunal, categoria]);

  const contagens = useMemo(() => {
    const c = { novas: 0, confirmar: 0, decidir: 0, lidas: 0, todas: 0 } as Record<AbaId, number>;
    for (const { pub, leitura } of filtradas) for (const a of ABAS) if (naAba(a.id, pub, leitura)) c[a.id]++;
    return c;
  }, [filtradas]);

  const itens = useMemo(() => {
    const recentes = (a: Publicacao, b: Publicacao) => b.disponibilizadaEm.localeCompare(a.disponibilizadaEm) || a.id.localeCompare(b.id);
    const lista = filtradas.filter(({ pub, leitura }) => naAba(aba, pub, leitura));
    return lista.sort((a, b) => {
      if (ordem === "fatal") {
        // Sem prazo em aberto vai para o fim.
        const fa = a.leitura.dataFatal ?? "9999", fb = b.leitura.dataFatal ?? "9999";
        return fa.localeCompare(fb) || recentes(a.pub, b.pub);
      }
      if (ordem === "tribunal") return a.pub.tribunal.localeCompare(b.pub.tribunal, "pt-BR") || recentes(a.pub, b.pub);
      return recentes(a.pub, b.pub);
    });
  }, [filtradas, aba, ordem]);

  const grupos = useMemo(() => {
    if (aba !== "confirmar" || ordem !== "fatal") return null;
    const g = {
      vencido: { chave: "vencido", titulo: "Vencidos", itens: [] as typeof itens },
      ja: { chave: "ja", titulo: "Hoje e no próximo dia útil", itens: [] as typeof itens },
      semana: { chave: "semana", titulo: "Nos próximos 5 dias úteis", itens: [] as typeof itens },
      depois: { chave: "depois", titulo: "Depois", itens: [] as typeof itens },
      sem: { chave: "sem", titulo: "Sem data", itens: [] as typeof itens },
    };
    for (const i of itens) {
      const fim = i.leitura.dataFatal;
      if (!fim) { g.sem.itens.push(i); continue; }
      if (fim < dados.hoje) { g.vencido.itens.push(i); continue; }
      const n = diasUteisAte(dados, fim);
      (n <= 1 ? g.ja : n <= 5 ? g.semana : g.depois).itens.push(i);
    }
    return Object.values(g).filter((x) => x.itens.length);
  }, [itens, aba, ordem, dados]);

  const filtrando = !!consulta.trim() || !!tribunal || !!categoria;
  const limpar = () => { setConsulta(""); setTribunal(""); setCategoria(""); };
  const abrir = (id: string) => ir({ tela: "publicacoes", id });
  const lerRapido = (pub: Publicacao) => { marcarPublicacaoLida(pub.id); avisar("Publicação marcada como lida."); };

  // Anterior e próxima seguem a lista que está na tela (aba, filtros e ordem atuais).
  const posicao = aberta ? itens.findIndex((i) => i.pub.id === aberta.id) : -1;
  const anterior = posicao > 0 ? itens[posicao - 1].pub.id : null;
  const proxima = posicao >= 0 && posicao < itens.length - 1 ? itens[posicao + 1].pub.id : null;

  const naoLidas = dados.publicacoes.filter((p) => !p.lida).length;
  // No cabeçalho, prazo é prazo (o mesmo número do Hoje, do menu e dos Indicadores); a audiência sugerida vai à parte.
  const prazosAConfirmar = dados.publicacoes.filter((p) => prazoDe(dados, p.prazoId)?.status === "sugerido").length;
  const audienciasAConfirmar = dados.publicacoes.filter((p) => eventoDe(dados, p.eventoId)?.status === "sugerido").length;
  const compacto = detalheAberto;

  const linhas = (xs: typeof itens) => (
    <ul className="divide-y divide-line">
      {xs.map(({ pub, leitura }) => (
        <li key={pub.id} className="relative">
          <Cartao pub={pub} leitura={leitura} selecionada={aberta?.id === pub.id} compacto={compacto} aoAbrir={() => abrir(pub.id)} />
          {!pub.lida && (
            <button type="button" onClick={() => lerRapido(pub)} aria-label={`Marcar como lida: ${pub.titulo}`} title="Marcar como lida"
              className="btn-ghost absolute right-2 top-2 size-10 p-0">
              <Check size={18} strokeWidth={1.5} aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <div ref={raiz}>
      <div className={detalheAberto ? "hidden @3xl/demo:block" : ""}>
        <CabecalhoDaTela
          titulo="Publicações"
          subtitulo={<>{plural(naoLidas, "para ler", "para ler")} · {plural(prazosAConfirmar, "prazo a confirmar", "prazos a confirmar")}{audienciasAConfirmar > 0 && <> · {plural(audienciasAConfirmar, "audiência a confirmar", "audiências a confirmar")}</>} · {dados.escritorio.captura}</>}
          acoes={
            <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>
              <ClipboardPaste size={16} strokeWidth={1.5} aria-hidden />Colar intimação
            </button>
          }
        />
      </div>

      <div className={detalheAberto ? "@3xl/demo:grid @3xl/demo:grid-cols-[19rem_minmax(0,1fr)] @3xl/demo:items-start @3xl/demo:gap-6" : ""}>
        {/* Lista */}
        <div className={`min-w-0 space-y-3 ${detalheAberto ? "hidden @3xl/demo:block" : ""}`}>
          <Abas abas={ABAS.map((a) => ({ ...a, contagem: contagens[a.id] }))} atual={aba} aoMudar={setAba} rotulo="Situação das publicações" />
          <p className="sr-only" role="status">
            {ABAS.find((a) => a.id === aba)?.rotulo}: {plural(itens.length, "publicação", "publicações")}{filtrando ? " com os filtros atuais" : ""}.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-full @3xl/demo:basis-56">
              <label htmlFor={idBusca} className="sr-only">Buscar nas publicações</label>
              <Search size={16} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input id={idBusca} type="search" value={consulta} onChange={(e) => setConsulta(e.target.value)} autoComplete="off" spellCheck={false}
                placeholder="Buscar por parte, cliente ou número" className="input pl-9 [&::-webkit-search-cancel-button]:hidden" />
            </div>
            <select aria-label="Tribunal" value={tribunal} onChange={(e) => setTribunal(e.target.value)} className={`input min-w-0 flex-1 basis-32 @3xl/demo:flex-none @3xl/demo:basis-auto @3xl/demo:w-auto ${compacto ? "@3xl/demo:hidden" : ""}`}>
              <option value="">Todos os tribunais</option>
              {tribunais.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select aria-label="Categoria" value={categoria} onChange={(e) => setCategoria(e.target.value as CategoriaDaPublicacao | "")} className={`input min-w-0 flex-1 basis-32 @3xl/demo:flex-none @3xl/demo:basis-auto @3xl/demo:w-auto ${compacto ? "@3xl/demo:hidden" : ""}`}>
              <option value="">Todas as categorias</option>
              {categorias.map((c) => <option key={c} value={c}>{ROTULO_DA_CATEGORIA[c]}</option>)}
            </select>
            <select aria-label="Ordem da lista" value={ordem} onChange={(e) => setOrdemEscolhida(e.target.value as Ordem)} className={`input min-w-0 flex-1 basis-full @3xl/demo:flex-none @3xl/demo:basis-auto @3xl/demo:w-auto ${compacto ? "@3xl/demo:hidden" : ""}`}>
              {ORDENS.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
            </select>
            {filtrando && (
              <button type="button" onClick={limpar} className="btn-ghost h-10 px-3"><X size={16} strokeWidth={1.5} aria-hidden />Limpar filtros</button>
            )}
          </div>
          {ordem === "fatal" && aba !== "confirmar" && itens.some((i) => !i.leitura.dataFatal) && (
            <p className="text-caption text-muted">Pela data fatal: as publicações sem prazo em aberto ficam no fim.</p>
          )}

          {itens.length ? (
            <div className="card overflow-hidden">
              {grupos ? grupos.map((g) => (
                <section key={g.chave} aria-label={g.titulo}>
                  <h3 className={`border-b px-4 py-2.5 text-overline ${g.chave === "vencido" || g.chave === "ja" ? "border-deadline-critical-line bg-deadline-critical-bg text-deadline-critical" : g.chave === "semana" ? "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon" : "border-line bg-sunken text-ink-2"}`}>
                    {g.titulo}<span className="mono font-medium tracking-normal opacity-80"> · {g.itens.length}</span>
                  </h3>
                  {linhas(g.itens)}
                </section>
              )) : linhas(itens)}
            </div>
          ) : filtrando ? (
            <EstadoVazio icone={SearchX} titulo="Nada encontrado com esses filtros."
              descricao={contagens.todas > 0 && aba !== "todas" ? `Há ${plural(contagens.todas, "publicação", "publicações")} com esses filtros em outras abas.` : "Tente outro nome, outro número ou limpe os filtros."}
              acao={<>
                <button type="button" className="btn-ghost h-10 px-3" onClick={limpar}>Limpar filtros</button>
                {aba !== "todas" && <button type="button" className="btn-ghost h-10 px-3" onClick={() => setAba("todas")}>Ver todas</button>}
              </>} />
          ) : (
            <EstadoVazio icone={Inbox} titulo={VAZIO[aba].titulo} descricao={VAZIO[aba].texto}
              acao={<>
                {aba === "novas" && contagens.confirmar > 0 && <button type="button" className="btn-primary h-10 px-3" onClick={() => setAba("confirmar")}>Ver prazos a confirmar</button>}
                {aba === "confirmar" && contagens.novas > 0 && <button type="button" className="btn-ghost h-10 px-3" onClick={() => setAba("novas")}>Ver publicações para ler</button>}
                {aba !== "todas" && <button type="button" className="btn-ghost h-10 px-3" onClick={() => setAba("todas")}>Ver todas</button>}
              </>} />
          )}

          {itens.length > 0 && !compacto && (
            <p className="text-caption text-muted">
              {plural(itens.length, "publicação", "publicações")} nesta lista. Dados fictícios: nenhum processo, parte ou valor é real.
            </p>
          )}
        </div>

        {/* Detalhe */}
        {detalheAberto && (
          aberta
            ? <Detalhe key={aberta.id} pub={aberta} anterior={anterior} proxima={proxima} posicao={posicao} total={itens.length} />
            : (
              <EstadoVazio icone={SearchX} titulo="Publicação não encontrada." descricao="Ela pode ter saído da caixa. Volte para a lista e escolha outra."
                acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "publicacoes" })}>Voltar para a lista</button>} />
            )
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Cartão da lista                                                                                          */
/* ------------------------------------------------------------------------------------------------------- */

function Cartao({ pub, leitura, selecionada, compacto, aoAbrir }: { pub: Publicacao; leitura: Leitura; selecionada: boolean; compacto: boolean; aoAbrir: () => void }) {
  const { dados } = useDemo();
  const processo = processoDe(dados, pub.processoId);
  const { prazo, evento } = leitura;
  const nova = !pub.lida;
  const situacao = prazo && prazo.status !== "concluido" ? situacaoDoPrazo(dados, prazo) : null;
  return (
    <button type="button" onClick={aoAbrir} aria-current={selecionada ? "true" : undefined}
      className={`flex w-full gap-3 border-l-4 p-3 text-left outline-none transition-colors hover:bg-sunken focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${nova ? "pr-14" : ""} ${compacto ? "" : "@3xl/demo:px-4 @3xl/demo:py-3.5"} ${selecionada ? "border-l-brand bg-brand-50" : "border-l-transparent"}`}>
      <span className="block w-[3.75rem] shrink-0 text-center">
        <span className={`mono block text-body ${nova ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{dataCurta(pub.disponibilizadaEm)}</span>
        <span className="block text-[11px] leading-tight text-muted uppercase">disponib.</span>
      </span>
      <span className="block min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          {nova && <span className="size-2 shrink-0 rounded-full bg-brand" role="img" aria-label="Não lida" title="Não lida" />}
          <Etiqueta cor={COR_DA_URGENCIA[pub.urgencia]}>{ROTULO_DA_URGENCIA[pub.urgencia]}</Etiqueta>
          <Etiqueta cor={COR_DA_CATEGORIA[pub.categoria]}>{ROTULO_DA_CATEGORIA[pub.categoria]}</Etiqueta>
        </span>
        <span className={`mt-1.5 block leading-snug [overflow-wrap:anywhere] ${nova ? "font-semibold text-ink" : "font-medium text-ink-2"} ${compacto ? "line-clamp-2 text-ui" : "text-body"}`}>{pub.titulo}</span>
        {processo && <span className="mt-0.5 block truncate text-small text-ink-2">{tituloDoProcesso(processo)}</span>}
        <span className="mt-1 block text-data text-muted [overflow-wrap:anywhere]">{pub.tribunal}{processo ? ` · ${processo.cnj}` : ""}</span>
        {!compacto && <span className="mt-1.5 line-clamp-2 text-small text-ink-2">{pub.resumo}</span>}
        {prazo ? (
          <span className="mt-1.5 block text-caption">
            <span className={prazo.status === "sugerido" ? "font-semibold text-warn" : "font-semibold text-brand-700"}>
              {prazo.status === "sugerido" ? "Prazo a confirmar" : prazo.status === "confirmado" ? "Prazo confirmado" : "Prazo cumprido"}
            </span>
            <span className="mono text-ink-2"> · {dataCurta(prazo.dataFatal)}</span>
            {situacao && <span className={TOM_DO_TEXTO[situacao.tom]}> · {situacao.texto}</span>}
          </span>
        ) : evento ? (
          <span className="mt-1.5 block text-caption">
            <span className={evento.status === "sugerido" ? "font-semibold text-warn" : "font-semibold text-brand-700"}>
              {evento.status === "sugerido" ? "Audiência a confirmar" : "Audiência na agenda"}
            </span>
            <span className="mono text-ink-2"> · {dataCurta(evento.data)}, {horaCurta(evento.hora)}</span>
          </span>
        ) : null}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Detalhe                                                                                                  */
/* ------------------------------------------------------------------------------------------------------- */

function Secao({ titulo, selo, children }: { titulo: string; selo?: ReactNode; children: ReactNode }) {
  return (
    <section className="card p-4 @3xl/demo:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-title-3 text-ink">{titulo}</h4>
        {selo}
      </div>
      {children}
    </section>
  );
}

function Detalhe({ pub, anterior, proxima, posicao, total }: { pub: Publicacao; anterior: string | null; proxima: string | null; posicao: number; total: number }) {
  const { dados, hoje, ir, voltar, substituir, avisar, marcarPublicacaoLida, confirmarPrazoDaPublicacao, concluirPrazo, adicionarTarefa } = useDemo();
  const processo = processoDe(dados, pub.processoId);
  const cliente = clienteDe(dados, processo?.clienteId);
  const { prazo, evento, pendente } = lerPublicacao(dados, pub);
  const outras = publicacoesDoProcesso(dados, pub.processoId).filter((p) => p.id !== pub.id);

  const [tarefaAberta, setTarefaAberta] = useState(false);
  const [tituloDaTarefa, setTituloDaTarefa] = useState("");
  const idForm = useId();
  const idCampo = useId();

  const abrir = (id: string) => ir({ tela: "publicacoes", id });
  // Anterior e próxima trocam a publicação SEM empilhar: o "Voltar" do celular sai do detalhe de uma vez.
  const trocar = (id: string) => substituir({ tela: "publicacoes", id });
  const naDemo = () => avisar(AVISO_SO_NA_CONTA, "info");
  const marcarLida = () => { marcarPublicacaoLida(pub.id); avisar("Publicação marcada como lida."); };
  const confirmar = () => {
    confirmarPrazoDaPublicacao(pub.id);
    if (prazo?.status === "sugerido") avisar(`Prazo confirmado. Vence em ${dataCurta(prazo.dataFatal)} e já está na Agenda e no Board.`);
    else if (evento) avisar(`Audiência confirmada na Agenda: ${dataCurta(evento.data)}, ${horaCurta(evento.hora)}.`);
  };
  const cumprir = () => {
    if (!prazo) return;
    concluirPrazo(prazo.id);
    avisar("Prazo cumprido. As tarefas ligadas a ele foram para Concluído no Board.");
  };
  const abrirTarefa = () => { setTituloDaTarefa(prazo && prazo.status !== "concluido" ? prazo.titulo : pub.providencia); setTarefaAberta(true); };
  const criarTarefa = (e: FormEvent) => {
    e.preventDefault();
    const titulo = tituloDaTarefa.trim();
    if (!titulo) return;
    adicionarTarefa(titulo, {
      descricao: pub.providencia,
      prioridade: pub.urgencia,
      processoId: pub.processoId,
      responsavelId: prazo?.responsavelId ?? processo?.responsavelId,
      ...(prazo && prazo.status !== "concluido" ? { vencimento: prazo.metaInterna, prazoId: prazo.id } : {}),
    });
    setTarefaAberta(false);
    avisar("Tarefa criada na coluna A fazer do Board.");
  };

  // Realce do trecho que fundamenta a leitura (sempre contido no texto).
  const corte = pub.trecho ? pub.texto.indexOf(pub.trecho) : -1;

  return (
    <article className="min-w-0 space-y-4" aria-label={`Publicação: ${pub.titulo}`}>
      {/* Barra do detalhe: voltar (celular), fechar (computador), anterior e próxima */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={voltar} className={`inline-flex min-h-10 items-center gap-1.5 rounded-sm text-ui text-ink-2 hover:text-ink @3xl/demo:hidden ${FOCO}`}>
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />Voltar
        </button>
        <p className="hidden text-caption text-muted @3xl/demo:block">
          {posicao >= 0 ? <>Publicação <span className="mono">{posicao + 1}</span> de <span className="mono">{total}</span> nesta lista</> : "Fora da lista atual"}
        </p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => anterior && trocar(anterior)} disabled={!anterior} aria-label="Publicação anterior" title="Anterior" className="btn-ghost size-10 p-0 disabled:opacity-40">
            <ChevronLeft size={18} strokeWidth={1.5} aria-hidden />
          </button>
          <button type="button" onClick={() => proxima && trocar(proxima)} disabled={!proxima} aria-label="Próxima publicação" title="Próxima" className="btn-ghost size-10 p-0 disabled:opacity-40">
            <ChevronRight size={18} strokeWidth={1.5} aria-hidden />
          </button>
          <button type="button" onClick={() => ir({ tela: "publicacoes" })} aria-label="Fechar a publicação" title="Fechar" className="btn-ghost hidden size-10 p-0 @3xl/demo:inline-flex">
            <X size={18} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
      </div>

      {/* Cabeçalho da publicação */}
      <header className="card p-4 @3xl/demo:p-5">
        <div className="flex flex-wrap items-center gap-1.5">
          {!pub.lida && <Etiqueta cor="brand">Não lida</Etiqueta>}
          <Etiqueta cor={COR_DA_URGENCIA[pub.urgencia]}>{ROTULO_DA_URGENCIA[pub.urgencia]}</Etiqueta>
          <Etiqueta cor={COR_DA_CATEGORIA[pub.categoria]}>{ROTULO_DA_CATEGORIA[pub.categoria]}</Etiqueta>
          <span className="text-caption text-muted">
            <span className="text-data text-ink-2">{pub.tribunal}</span> · disponibilizada em <span className="mono">{dataCompleta(pub.disponibilizadaEm)}</span>
          </span>
        </div>
        <h3 className="mt-2 text-title-3 text-ink [overflow-wrap:anywhere] @3xl/demo:text-title-2">{pub.titulo}</h3>

        {processo && (
          <dl className="mt-3 space-y-1 text-small">
            <div><dt className="sr-only">Partes</dt><dd className="text-ink [overflow-wrap:anywhere]">{tituloDoProcesso(processo)}</dd></div>
            <div>
              <dt className="sr-only">Número do processo</dt>
              <dd>
                <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })} title="Abrir o processo"
                  className={`inline-flex min-h-10 items-center rounded-sm text-left underline-offset-4 hover:underline ${FOCO}`}>
                  <Cnj numero={processo.cnj} className="text-ink" />
                </button>
              </dd>
            </div>
            <div><dt className="sr-only">Órgão</dt><dd className="text-muted [overflow-wrap:anywhere]">{pub.orgao}</dd></div>
            {cliente && (
              <div className="flex flex-wrap items-center gap-x-1.5">
                <dt className="text-muted">Cliente:</dt>
                <dd>
                  <button type="button" onClick={() => ir({ tela: "clientes", id: cliente.id })} className={`btn-link inline-flex min-h-10 items-center text-left text-small [overflow-wrap:anywhere]`}>{cliente.nome}</button>
                </dd>
              </div>
            )}
          </dl>
        )}

        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          {!pub.lida && (
            <button type="button" onClick={marcarLida} className={`${pendente ? "btn-ghost" : "btn-primary"} h-10 px-3`}>
              <Check size={16} strokeWidth={1.5} aria-hidden />Marcar como lida
            </button>
          )}
          <button type="button" onClick={abrirTarefa} className="btn-ghost h-10 px-3"><ListPlus size={16} strokeWidth={1.5} aria-hidden />Criar tarefa</button>
          <button type="button" onClick={naDemo} className="btn-ghost h-10 px-3"><FileText size={16} strokeWidth={1.5} aria-hidden />Certidão do DJEN</button>
          <button type="button" onClick={naDemo} className="btn-ghost h-10 px-3 text-danger"><Trash2 size={16} strokeWidth={1.5} aria-hidden />Descartar</button>
        </div>
        {pub.lida && <p className="mt-2 flex items-center gap-1.5 text-caption text-muted"><Check size={14} strokeWidth={1.75} aria-hidden />Lida. Continua na caixa, na aba Lidas.</p>}
      </header>

      {/* Providência sugerida */}
      <section className="rounded-[14px] border border-brand-100 bg-brand-50 p-4 @3xl/demo:p-5">
        <h4 className="eyebrow text-brand-700">Providência sugerida</h4>
        <p className="mt-1.5 text-body text-ink [overflow-wrap:anywhere]">{pub.providencia}</p>
        <p className="mt-2 text-caption text-muted">Sugestão para orientar a triagem. A decisão é sua.</p>
      </section>

      {/* Prazo */}
      {prazo && (
        <section className={`card p-4 @3xl/demo:p-5 ${prazo.status === "sugerido" ? "dashed-pending" : ""}`} aria-label="Prazo">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className={`eyebrow ${prazo.status === "sugerido" ? "text-warn" : "text-brand-700"}`}>
              {prazo.status === "sugerido" ? "Prazo a confirmar" : prazo.status === "confirmado" ? "Prazo confirmado" : "Prazo cumprido"}
            </h4>
            <Etiqueta icone={Scale}>Data pelas regras</Etiqueta>
          </div>
          <p className="mt-1.5 text-ui text-ink [overflow-wrap:anywhere]">{prazo.titulo}</p>
          <p className="mt-0.5 text-small text-ink-2 [overflow-wrap:anywhere]">
            {prazo.dias} dias {prazo.contagem === "uteis" ? "úteis" : "corridos"} · {prazo.fundamento}
          </p>
          {prazo.status === "sugerido" && <p className="mt-1 text-small text-ink-2">Confira a contagem antes de confirmar.</p>}

          <div className="mt-3 rounded-lg bg-sunken p-3">
            <p className="eyebrow">Data fatal</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className={`mono text-title-2 ${prazo.status === "concluido" ? "text-muted" : "text-ink"}`}>{dataCompleta(prazo.dataFatal)}</p>
              <SeloDoPrazo prazo={prazo} />
            </div>
            <p className="mt-1 text-small text-ink-2">{diaDaSemana(prazo.dataFatal)}</p>
            <p className="mt-2 border-t border-line pt-2 text-small text-ink-2">
              Meta interna: <span className="text-data text-ink">{dataComSemana(prazo.metaInterna)}</span> (2 dias úteis antes)
            </p>
          </div>

          <div className="mt-4">
            <p className="text-ui text-ink">Como contamos</p>
            <dl className="mt-2 divide-y divide-line rounded-lg border border-line">
              {prazo.conta.map((linha) => (
                <div key={linha.rotulo} className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-small ${linha.destaque ? "bg-sunken font-semibold text-ink" : "text-ink-2"}`}>
                  <dt className="min-w-0 [overflow-wrap:anywhere]">{linha.rotulo}</dt>
                  <dd className="mono ml-auto min-w-0 text-right text-ink [overflow-wrap:anywhere]">{linha.valor}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-small text-ink-2 [overflow-wrap:anywhere]">{prazo.resumoDaConta}</p>
          </div>

          <div className="mt-3 flex items-center gap-2 text-small text-ink-2">
            <Avatar pessoa={pessoaDe(dados, prazo.responsavelId)} />
            <span className="min-w-0 truncate">Responsável: {pessoaDe(dados, prazo.responsavelId)?.tratamento ?? "a definir"}</span>
          </div>

          <div className="mt-4 border-t border-line pt-4">
            {prazo.status === "sugerido" ? (
              <>
                <div className="flex flex-col gap-2 @3xl/demo:flex-row @3xl/demo:flex-wrap">
                  <button type="button" onClick={confirmar} className="btn-brand h-11 px-4"><Check size={16} strokeWidth={1.75} aria-hidden />Confirmar prazo</button>
                  <button type="button" onClick={naDemo} className="btn-ghost h-11 px-4">Ajustar data</button>
                  <button type="button" onClick={cumprir} className="btn-ghost h-11 px-4">Já foi cumprido</button>
                </div>
                <p className="mt-2 text-caption text-muted">Ao confirmar, o prazo vai para a Agenda, a tarefa nasce no Board e a publicação fica como lida.</p>
              </>
            ) : prazo.status === "confirmado" ? (
              <div className="flex flex-col gap-2 @3xl/demo:flex-row @3xl/demo:flex-wrap">
                <button type="button" onClick={() => ir({ tela: "agenda", id: prazo.id })} className="btn-primary h-11 px-4"><CalendarDays size={16} strokeWidth={1.5} aria-hidden />Ver na agenda</button>
                <button type="button" onClick={cumprir} className="btn-ghost h-11 px-4"><Check size={16} strokeWidth={1.5} aria-hidden />Já foi cumprido</button>
                <button type="button" onClick={() => ir({ tela: "processos", id: prazo.processoId, aba: "prazos" })} className="btn-ghost h-11 px-4">Prazos do processo</button>
              </div>
            ) : (
              <p className="text-small text-ink-2">
                Este prazo já foi cumprido{prazo.concluidoEm ? <> em <span className="mono">{dataCompleta(prazo.concluidoEm)}</span></> : null}. Nada a fazer aqui.
              </p>
            )}
          </div>
          <p className="mt-3 text-caption text-muted">Sugestão automática. A contagem final é responsabilidade do advogado. Confira feriados locais e suspensões do tribunal.</p>
        </section>
      )}

      {/* Audiência sugerida pela pauta */}
      {evento && (
        <section className={`card p-4 @3xl/demo:p-5 ${evento.status === "sugerido" ? "dashed-pending" : ""}`} aria-label="Audiência">
          <h4 className={`eyebrow ${evento.status === "sugerido" ? "text-warn" : "text-brand-700"}`}>
            {evento.status === "sugerido" ? `${ROTULO_DO_TIPO_DE_EVENTO[evento.tipo]} a confirmar` : `${ROTULO_DO_TIPO_DE_EVENTO[evento.tipo]} na agenda`}
          </h4>
          <p className="mt-1.5 text-ui text-ink [overflow-wrap:anywhere]">{evento.titulo}</p>
          <div className="mt-3 rounded-lg bg-sunken p-3">
            <p className="eyebrow">Data e hora</p>
            <p className="mono mt-1 text-title-2 text-ink">{dataCompleta(evento.data)} · {horaCurta(evento.hora)}</p>
            <p className="mt-1 text-small text-ink-2">{diaDaSemana(evento.data)}, {dataRelativa(evento.data, hoje)}</p>
          </div>
          <ul className="mt-3 space-y-1.5 text-small text-ink-2">
            <li className="flex gap-2"><MapPin size={16} strokeWidth={1.5} aria-hidden className="mt-px shrink-0 text-muted" /><span className="min-w-0 [overflow-wrap:anywhere]">{evento.local} ({evento.modalidade === "virtual" ? "virtual" : "presencial"})</span></li>
            <li className="flex gap-2"><Clock size={16} strokeWidth={1.5} aria-hidden className="mt-px shrink-0 text-muted" /><span>Duração prevista: {evento.duracaoMin} min</span></li>
          </ul>
          <div className="mt-3 flex items-center gap-2 text-small text-ink-2">
            <Avatar pessoa={pessoaDe(dados, evento.responsavelId)} />
            <span className="min-w-0 truncate">Responsável: {pessoaDe(dados, evento.responsavelId)?.tratamento ?? "a definir"}</span>
          </div>
          <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4 @3xl/demo:flex-row @3xl/demo:flex-wrap">
            {evento.status === "sugerido" && (!prazo || prazo.status !== "sugerido") && (
              <button type="button" onClick={confirmar} className="btn-brand h-11 px-4"><Check size={16} strokeWidth={1.75} aria-hidden />Confirmar na agenda</button>
            )}
            <button type="button" onClick={() => ir({ tela: "agenda", id: evento.id })} className={`${evento.status === "sugerido" ? "btn-ghost" : "btn-primary"} h-11 px-4`}>
              <CalendarDays size={16} strokeWidth={1.5} aria-hidden />Ver na agenda
            </button>
          </div>
          {evento.status === "sugerido" && <p className="mt-2 text-caption text-muted">Data lida do texto da publicação. Confira antes de confirmar.</p>}
        </section>
      )}

      {/* Sem prazo nem audiência */}
      {!prazo && !evento && (
        <section className="card p-4 @3xl/demo:p-5" aria-label="Prazo">
          <h4 className="eyebrow">Prazo</h4>
          <p className="mt-2 text-small text-ink-2">Não identificamos prazo nesta publicação. Se houver, informe a data fatal.</p>
          <button type="button" onClick={naDemo} className="btn-ghost mt-3 h-10 px-3"><CalendarDays size={16} strokeWidth={1.5} aria-hidden />Informar data fatal</button>
        </section>
      )}

      {/* Resumo da IA */}
      <Secao titulo="Resumo" selo={<Etiqueta icone={Sparkles}>Gerado por IA</Etiqueta>}>
        <p className="mt-2 text-body text-ink [overflow-wrap:anywhere]">{pub.resumo}</p>
        {pub.trecho && (
          <p className="mt-3 border-t border-line pt-3 text-small text-ink-2 [overflow-wrap:anywhere]">
            De onde saiu esta leitura: <mark className="rounded-sm bg-deadline-soon-bg px-1 text-ink">{pub.trecho}</mark>
          </p>
        )}
      </Secao>

      {/* Texto integral */}
      <Secao titulo="Texto integral">
        <p className="mt-2 rounded-lg bg-sunken p-3 text-document text-ink [overflow-wrap:anywhere]">
          {corte >= 0 && pub.trecho ? (
            <>
              {pub.texto.slice(0, corte)}
              <mark className="rounded-sm bg-deadline-soon-bg px-0.5 text-ink">{pub.trecho}</mark>
              {pub.texto.slice(corte + pub.trecho.length)}
            </>
          ) : pub.texto}
        </p>
      </Secao>

      {/* De onde veio */}
      <Secao titulo="De onde veio">
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-small @3xl/demo:grid-cols-2">
          <div><dt className="text-muted">Fonte</dt><dd className="text-ink">DJEN (Diário de Justiça Eletrônico Nacional)</dd></div>
          <div><dt className="text-muted">Tribunal</dt><dd className="text-ink [overflow-wrap:anywhere]">{pub.tribunal} · {pub.orgao}</dd></div>
          <div><dt className="text-muted">Disponibilizada no DJEN</dt><dd className="mono text-ink">{dataCompleta(pub.disponibilizadaEm)} ({dataRelativa(pub.disponibilizadaEm, hoje)})</dd></div>
          <div><dt className="text-muted">Considerada publicada</dt><dd className="mono text-ink">{dataCompleta(pub.publicadaEm)}</dd></div>
        </dl>
      </Secao>

      {/* Outras publicações do mesmo processo */}
      {outras.length > 0 && (
        <section className="card overflow-hidden" aria-label="Outras publicações do processo">
          <h4 className="eyebrow border-b border-line bg-sunken px-4 py-2.5">Outras publicações do processo</h4>
          <ul className="divide-y divide-line">
            {outras.map((o) => (
              <li key={o.id}>
                <button type="button" onClick={() => abrir(o.id)} className="flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors hover:bg-sunken focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
                  <span className="mono w-11 shrink-0 text-small text-ink-2">{dataCurta(o.disponibilizadaEm)}</span>
                  <span className={`min-w-0 flex-1 text-small [overflow-wrap:anywhere] ${o.lida ? "text-ink-2" : "font-semibold text-ink"}`}>{o.titulo}</span>
                  <ChevronRight size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-muted" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Dialogo aberto={tarefaAberta} aoFechar={() => setTarefaAberta(false)} titulo="Criar tarefa"
        descricao={processo ? tituloDoProcesso(processo) : undefined}
        rodape={<>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => setTarefaAberta(false)}>Cancelar</button>
          <button type="submit" form={idForm} className="btn-primary h-10 px-3" disabled={!tituloDaTarefa.trim()}>Criar tarefa</button>
        </>}>
        <form id={idForm} onSubmit={criarTarefa}>
          <label htmlFor={idCampo} className="label">O que precisa ser feito</label>
          <input id={idCampo} data-foco-inicial type="text" className="input" maxLength={120} autoComplete="off"
            value={tituloDaTarefa} onChange={(e) => setTituloDaTarefa(e.target.value)} />
          <p className="hint">
            Vai para a coluna A fazer do Board, ligada a este processo{prazo && prazo.status !== "concluido" ? <>, com vencimento na meta interna ({dataCurta(prazo.metaInterna)})</> : null}.
          </p>
        </form>
      </Dialogo>
    </article>
  );
}
