"use client";
/**
 * Tela "Clientes" da demonstração: a carteira (busca + filtros) e a ficha do cliente (visão geral, atendimentos,
 * financeiro e anotações). Espelha src/app/app/(shell)/clientes. Contrato: topo de src/components/demo/tipos.ts.
 * Só variantes de container (@3xl/demo:), nada preso à janela, e o relógio é sempre dados.hoje.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft, CalendarPlus, Check, Download, Gavel, Mail, MapPin, Merge, MessageCircle, MoreHorizontal, Pencil, Phone, Plus,
  Search, SearchX, Trash2, Users, Video, X, type LucideIcon,
} from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  Abas, Avatar, CabecalhoDaTela, Cnj, Dialogo, EstadoVazio, Etiqueta, SeloDoPrazo, usePrenderFoco,
  dataCompleta, dataCurta, formatarCNJ, horaCurta, iniciais, moeda, semAcento, somarDias,
  lancamentosDoCliente, pessoaDe, prazosAbertos, processosDoCliente, publicacoesDoProcesso, situacaoDoLancamento,
  tituloDoProcesso, ROTULO_DA_SITUACAO_DO_LANCAMENTO,
} from "@/components/demo/pecas";
import {
  ROTULO_DA_CATEGORIA, ROTULO_DO_STATUS_DO_PROCESSO, ROTULO_DO_TIPO_DE_EVENTO,
  type Cliente, type DadosDemo, type Evento, type Lancamento, type Prazo, type Processo, type Publicacao, type Tarefa, type TipoDeEvento,
  AVISO_SO_NA_CONTA,
} from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const VAZIO_LEVE = "rounded-[14px] border border-dashed border-line px-4 py-4 text-small text-ink-2";
const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);

/* ------------------------------------------------------------------------------------------------------- */
/* Contas por cliente (sempre a partir dos dados do contexto)                                               */
/* ------------------------------------------------------------------------------------------------------- */

type Resumo = {
  cliente: Cliente;
  processos: Processo[];
  /** Prazos não concluídos dos processos do cliente, do mais próximo ao mais distante. */
  prazos: Prazo[];
  /** Receitas pendentes (inclui as vencidas), por vencimento. */
  pendentes: Lancamento[];
  vencidos: Lancamento[];
  totalEmAberto: number;
  totalVencido: number;
  totalAVencer: number;
  /** Texto para a busca, já sem acento. */
  indice: string;
};

const soma = (lista: Lancamento[]) => lista.reduce((s, l) => s + l.valor, 0);

function resumir(dados: DadosDemo, cliente: Cliente, abertos: Prazo[]): Resumo {
  const processos = processosDoCliente(dados, cliente.id);
  const ids = new Set(processos.map((p) => p.id));
  const prazos = abertos.filter((p) => ids.has(p.processoId));
  const pendentes = lancamentosDoCliente(dados, cliente.id)
    .filter((l) => l.tipo === "receita" && l.status === "pendente")
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const vencidos = pendentes.filter((l) => situacaoDoLancamento(dados, l) === "atrasado");
  const totalEmAberto = soma(pendentes), totalVencido = soma(vencidos);
  const indice = semAcento([
    cliente.nome, cliente.detalhe, cliente.cidade, ...cliente.etiquetas,
    ...processos.flatMap((p) => [p.cnj, p.cnj.replace(/\D/g, ""), p.parteContraria]),
  ].join(" "));
  return { cliente, processos, prazos, pendentes, vencidos, totalEmAberto, totalVencido, totalAVencer: totalEmAberto - totalVencido, indice };
}

type Filtro = "todos" | "prazo7" | "vencido" | "sem_processo";
const FILTROS: readonly { id: Filtro; rotulo: string }[] = [
  { id: "todos", rotulo: "Todos" },
  { id: "prazo7", rotulo: "Prazo em 7 dias" },
  { id: "vencido", rotulo: "Com valor vencido" },
  { id: "sem_processo", rotulo: "Sem processo" },
];
const VAZIO_DO_FILTRO: Record<Filtro, string> = {
  todos: "Nenhum cliente cadastrado.",
  prazo7: "Nenhum cliente com prazo nos próximos 7 dias.",
  vencido: "Nenhum cliente com valor vencido.",
  sem_processo: "Todos os clientes têm processo ligado.",
};

function passaNoFiltro(r: Resumo, filtro: Filtro, limite7: string): boolean {
  if (filtro === "prazo7") return r.prazos.some((p) => p.dataFatal <= limite7);
  if (filtro === "vencido") return r.totalVencido > 0;
  if (filtro === "sem_processo") return r.processos.length === 0;
  return true;
}

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

export function TelaClientes() {
  const { dados, hoje, rota, ir, voltar, avisar } = useDemo();
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [novoAberto, setNovoAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);

  const resumos = useMemo(() => {
    const abertos = prazosAbertos(dados);
    return [...dados.clientes].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((c) => resumir(dados, c, abertos));
  }, [dados]);

  // Ao abrir ou fechar uma ficha, a área rolável do casco volta para o topo.
  useEffect(() => {
    const area = raiz.current?.closest<HTMLElement>("[data-demo-conteudo]");
    if (area) area.scrollTop = 0;
  }, [rota.id]);

  if (rota.id) {
    const resumo = resumos.find((r) => r.cliente.id === rota.id);
    return (
      <div ref={raiz}>
        {resumo ? (
          <Ficha key={resumo.cliente.id} resumo={resumo} abaInicial={rota.aba} />
        ) : (
          <>
            <CabecalhoDaTela titulo="Cliente" aoVoltar={voltar} />
            <EstadoVazio icone={SearchX} titulo="Cliente não encontrado" descricao="Este cadastro não existe na demonstração."
              acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => ir("clientes")}>Ver todos os clientes</button>} />
          </>
        )}
      </div>
    );
  }

  const limite7 = somarDias(hoje, 7);
  const q = semAcento(busca.trim());
  const daBusca = q ? resumos.filter((r) => r.indice.includes(q) || r.indice.includes(q.replace(/[.\-\s]/g, ""))) : resumos;
  const contagem = (f: Filtro) => daBusca.filter((r) => passaNoFiltro(r, f, limite7)).length;
  const linhas = daBusca.filter((r) => passaNoFiltro(r, filtro, limite7));
  const total = dados.clientes.length;

  return (
    <div ref={raiz}>
      <CabecalhoDaTela titulo="Clientes"
        subtitulo="Quem o escritório representa, com processos, prazos e valores em aberto. Cada ficha num lugar só."
        acoes={<>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar("Na demonstração a planilha não é gerada. Crie sua conta para baixar a carteira em CSV ou Excel.", "info")}>
            <Download size={16} strokeWidth={1.5} aria-hidden />Baixar CSV
          </button>
          <button type="button" className="btn-primary h-10 px-3" aria-haspopup="dialog" onClick={() => setNovoAberto(true)}>
            <Plus size={16} strokeWidth={1.5} aria-hidden />Novo cliente
          </button>
        </>} />

      <p className="eyebrow mb-3">Carteira <span className="mono font-medium tracking-normal">· {total} {plural(total, "cliente", "clientes")}</span></p>

      <div className="card mb-3 p-3" role="search">
        <div className="relative w-full @3xl/demo:w-96">
          <Search size={16} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value.slice(0, 60))}
            onKeyDown={(e) => { if (e.key === "Escape" && busca) { e.preventDefault(); e.stopPropagation(); setBusca(""); } }}
            className="input h-10 w-full pl-9 pr-11 [&::-webkit-search-cancel-button]:hidden" placeholder="Nome, cidade ou processo" aria-label="Buscar cliente por nome, cidade, etiqueta ou número do processo" />
          {busca && (
            <button type="button" onClick={() => setBusca("")} aria-label="Apagar texto da busca"
              className={`absolute right-0 top-0 grid size-10 place-items-center rounded-md text-muted hover:text-ink ${FOCO}`}>
              <X size={16} strokeWidth={1.5} aria-hidden />
            </button>
          )}
        </div>
      </div>

      <Abas rotulo="Filtrar clientes" className="mb-2" atual={filtro} aoMudar={setFiltro}
        abas={FILTROS.map((f) => ({ id: f.id, rotulo: f.rotulo, contagem: contagem(f.id) }))} />

      <p className="mb-3 text-small text-muted" role="status" aria-live="polite">
        <span className="mono tabular">{linhas.length}</span> {plural(linhas.length, "cliente", "clientes")}{q ? <> para “{busca.trim()}”</> : null}
      </p>

      {linhas.length ? (
        <ul className="card divide-y divide-line overflow-hidden">
          {linhas.map((r) => <LinhaDoCliente key={r.cliente.id} resumo={r} />)}
        </ul>
      ) : q ? (
        <EstadoVazio icone={SearchX} titulo={`Nenhum cliente encontrado para “${busca.trim()}”.`}
          descricao="Busque por parte do nome, cidade, etiqueta ou número do processo."
          acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => setBusca("")}>Limpar busca</button>} />
      ) : (
        <EstadoVazio icone={Users} titulo={VAZIO_DO_FILTRO[filtro]}
          acao={filtro !== "todos" ? <button type="button" className="btn-ghost h-10 px-3" onClick={() => setFiltro("todos")}>Ver todos</button> : undefined} />
      )}

      <DialogoNovoCliente aberto={novoAberto} aoFechar={() => setNovoAberto(false)} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Lista                                                                                                    */
/* ------------------------------------------------------------------------------------------------------- */

function Iniciais({ nome, grande = false }: { nome: string; grande?: boolean }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full border border-brand-100 bg-brand-50 font-semibold text-brand-700 ${grande ? "size-12 text-heading @3xl/demo:size-14" : "size-10 text-small"}`}>
      {iniciais(nome)}
    </span>
  );
}

function LinhaDoCliente({ resumo: r }: { resumo: Resumo }) {
  const { ir } = useDemo();
  const c = r.cliente;
  const proximo = r.prazos[0];
  const temResumo = r.processos.length > 0 || !!proximo || r.totalEmAberto > 0;
  return (
    <li className="relative flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 transition-quick hover:bg-sunken/60 @3xl/demo:px-5 @3xl/demo:py-3.5">
      <Iniciais nome={c.nome} />
      <div className="min-w-0 flex-1 basis-40">
        <button type="button" onClick={() => ir({ tela: "clientes", id: c.id })}
          className={`block max-w-full rounded-sm text-left text-ui font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline ${FOCO}`}>
          {c.nome}
        </button>
        <p className="mt-0.5 truncate text-small text-muted">{c.detalhe} · {c.cidade}</p>
      </div>
      {temResumo && (
        <div className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-1 pl-14 text-small @3xl/demo:w-auto @3xl/demo:max-w-[62%] @3xl/demo:justify-end @3xl/demo:pl-0">
          {r.processos.length > 0 && (
            <ul className="flex min-w-0 flex-wrap items-center gap-x-2" aria-label="Processos">
              {r.processos.slice(0, 2).map((p) => (
                <li key={p.id} className="min-w-0">
                  <button type="button" onClick={() => ir({ tela: "processos", id: p.id })} aria-label={`Abrir o processo ${formatarCNJ(p.cnj)}`}
                    className={`group relative z-[1] inline-flex min-h-10 max-w-full items-center rounded-md ${FOCO}`}>
                    <span className="badge mono max-w-full rounded-md border-line bg-canvas text-ink-2 group-hover:bg-sunken"><span className="truncate">{formatarCNJ(p.cnj)}</span></span>
                  </button>
                </li>
              ))}
              {r.processos.length > 2 && <li className="text-caption tabular text-muted">+{r.processos.length - 2}</li>}
            </ul>
          )}
          {proximo && <span className="inline-flex items-center gap-1.5 text-muted">Prazo <SeloDoPrazo prazo={proximo} comData /></span>}
          {r.totalVencido > 0 && <span className="whitespace-nowrap text-danger">Vencido <strong className="mono font-semibold">{moeda(r.totalVencido)}</strong></span>}
          {r.totalAVencer > 0 && <span className="whitespace-nowrap text-ink-2">A vencer <strong className="mono font-semibold text-ink">{moeda(r.totalAVencer)}</strong></span>}
        </div>
      )}
    </li>
  );
}

function DialogoNovoCliente({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const { avisar } = useDemo();
  const [nome, setNome] = useState("");
  const [tipo, setTipo] = useState<"pf" | "pj">("pf");
  const idForm = useId();
  const fechar = () => { setNome(""); setTipo("pf"); aoFechar(); };
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) return;
    fechar();
    avisar(AVISO_SO_NA_CONTA, "info");
  };
  return (
    <Dialogo aberto={aberto} aoFechar={fechar} titulo="Novo cliente" descricao="Só o nome é obrigatório. O resto dá para completar depois, na ficha."
      rodape={<>
        <button type="button" className="btn-ghost h-10 px-3" onClick={fechar}>Cancelar</button>
        <button type="submit" form={idForm} className="btn-primary h-10 px-3" disabled={!nome.trim()}>Cadastrar cliente</button>
      </>}>
      <form id={idForm} onSubmit={enviar} className="space-y-4">
        <div>
          <label className="label" htmlFor={`${idForm}-nome`}>Nome ou razão social</label>
          <input id={`${idForm}-nome`} data-foco-inicial className="input mt-1 h-10 w-full" value={nome} maxLength={80} autoComplete="off"
            onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Comércio Exemplo Ltda." />
        </div>
        <fieldset>
          <legend className="label">Tipo</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {([["pf", "Pessoa física"], ["pj", "Pessoa jurídica"]] as const).map(([k, rotulo]) => (
              <button key={k} type="button" aria-pressed={tipo === k} onClick={() => setTipo(k)}
                className={`inline-flex h-10 items-center rounded-lg border px-3 text-ui transition-quick ${FOCO} ${tipo === k ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken"}`}>
                {rotulo}
              </button>
            ))}
          </div>
        </fieldset>
        <p className="hint">Na demonstração o cadastro não é gravado. Documento, telefone e e-mail ficam de fora de propósito.</p>
      </form>
    </Dialogo>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Ficha do cliente                                                                                         */
/* ------------------------------------------------------------------------------------------------------- */

type AbaDaFicha = "visao" | "atendimentos" | "financeiro" | "anotacoes";
const ABAS_DA_FICHA: readonly AbaDaFicha[] = ["visao", "atendimentos", "financeiro", "anotacoes"];
type Nota = { id: number; texto: string };

const ICONE_DO_EVENTO: Record<TipoDeEvento, LucideIcon> = {
  audiencia: Gavel, sessao: Gavel, pericia: Search, atendimento: Users, reuniao: Users, diligencia: MapPin,
};

function Secao({ titulo, contagem, voz, acao, children }: { titulo: string; contagem?: number; voz?: string; acao?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h3 className="text-heading text-ink">{titulo}{contagem != null && <span className="mono ml-1.5 text-small font-medium text-muted">· {contagem}</span>}</h3>
          {voz && <p className="mt-0.5 text-small text-muted">{voz}</p>}
        </div>
        {acao}
      </div>
      {children}
    </section>
  );
}

function Ficha({ resumo: r, abaInicial }: { resumo: Resumo; abaInicial?: string }) {
  const { dados, hoje, ir, voltar, avisar } = useDemo();
  const c = r.cliente;
  const [aba, setAba] = useState<AbaDaFicha>(ABAS_DA_FICHA.find((a) => a === abaInicial) ?? "visao");
  const [menuAberto, setMenuAberto] = useState(false);
  const [retornoAberto, setRetornoAberto] = useState(false);
  const [notas, setNotas] = useState<Nota[]>([]);

  const idsDosProcessos = useMemo(() => new Set(r.processos.map((p) => p.id)), [r.processos]);
  const eventos = useMemo(
    () => dados.eventos
      .filter((e) => e.clienteId === c.id || (!!e.processoId && idsDosProcessos.has(e.processoId)))
      .sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora)),
    [dados.eventos, c.id, idsDosProcessos],
  );
  const responsavel = pessoaDe(dados, c.responsavelId);
  const semContato = () => avisar("Na demonstração os clientes não têm telefone nem e-mail. No painel, este botão abre a conversa com o cliente.", "info");
  const naoSalva = () => avisar(AVISO_SO_NA_CONTA, "info");

  return (
    <div className="space-y-5 @3xl/demo:space-y-6">
      <div>
        <button type="button" onClick={voltar} className={`mb-2 inline-flex min-h-10 items-center gap-1.5 rounded-sm text-ui text-ink-2 hover:text-ink ${FOCO}`}>
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />Voltar
        </button>
        <header className="card flex flex-wrap items-start gap-x-4 gap-y-3 p-4 @3xl/demo:p-6">
          <Iniciais nome={c.nome} grande />
          <div className="min-w-0 flex-1 basis-56">
            <p className="eyebrow">Cliente · {c.tipo === "pj" ? "Pessoa jurídica" : "Pessoa física"}</p>
            <h2 className="mt-1 text-title-2 text-ink [overflow-wrap:anywhere] @3xl/demo:text-title-1">{c.nome}</h2>
            <p className="mt-1 text-small text-muted">Cliente desde <time dateTime={c.clienteDesde} className="mono tabular">{dataCompleta(c.clienteDesde)}</time> · {c.cidade}</p>
            {c.etiquetas.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2" aria-label="Etiquetas">
                {c.etiquetas.map((e) => <li key={e} className="min-w-0"><Etiqueta>{e}</Etiqueta></li>)}
              </ul>
            )}
          </div>
          <div className="flex w-full flex-col gap-2 @3xl/demo:ml-auto @3xl/demo:w-auto @3xl/demo:items-end">
            <MenuDeAcoes aberto={menuAberto} aoAlternar={setMenuAberto} aoEditar={naoSalva} aoEscolher={naoSalva} />
            <div className="flex flex-wrap gap-2 @3xl/demo:justify-end">
              <button type="button" className="btn-ghost h-10 px-3" onClick={semContato}><MessageCircle size={16} strokeWidth={1.5} aria-hidden />WhatsApp</button>
              <button type="button" className="btn-ghost h-10 px-3" onClick={semContato}><Phone size={16} strokeWidth={1.5} aria-hidden />Ligar</button>
              <button type="button" className="btn-ghost h-10 px-3" onClick={semContato}><Mail size={16} strokeWidth={1.5} aria-hidden />E-mail</button>
            </div>
          </div>
        </header>
      </div>

      <Abas rotulo="Seções da ficha do cliente" atual={aba} aoMudar={setAba} abas={[
        { id: "visao", rotulo: "Visão geral" },
        { id: "atendimentos", rotulo: "Atendimentos", contagem: eventos.length },
        { id: "financeiro", rotulo: "Financeiro", contagem: r.pendentes.length },
        { id: "anotacoes", rotulo: "Anotações", contagem: notas.length || null },
      ]} />

      {aba === "visao" && (
        <div className="grid grid-cols-1 gap-5 @3xl/demo:grid-cols-[minmax(0,1fr)_320px] @3xl/demo:gap-6">
          <div className="min-w-0 space-y-5 @3xl/demo:space-y-6">
            <Secao titulo="Contato" acao={<button type="button" className={`btn-link min-h-10 ${FOCO}`} onClick={naoSalva}>Editar</button>}>
              <dl className="card divide-y divide-line">
                <LinhaDeContato rotulo={c.tipo === "pj" ? "Contato" : "Profissão"}>{c.detalhe.replace(/^Contato:\s*/, "")}</LinhaDeContato>
                <LinhaDeContato rotulo="Cidade">{c.cidade}</LinhaDeContato>
                <LinhaDeContato rotulo="Responsável">
                  {responsavel ? <span className="inline-flex items-center gap-2"><Avatar pessoa={responsavel} />{responsavel.tratamento} <span className="text-muted">· {responsavel.cargo}</span></span> : "Sem responsável"}
                </LinhaDeContato>
                <LinhaDeContato rotulo="Telefone"><span className="italic text-muted">Oculto na demonstração</span></LinhaDeContato>
                <LinhaDeContato rotulo="E-mail"><span className="italic text-muted">Oculto na demonstração</span></LinhaDeContato>
              </dl>
            </Secao>

            <Secao titulo="Processos" contagem={r.processos.length} voz={r.processos.length ? "Os casos deste cliente e o próximo prazo de cada um." : undefined}
              acao={<button type="button" className="btn-ghost h-10 px-3" onClick={naoSalva}>Cadastrar processo</button>}>
              {r.processos.length ? (
                <ul className="card divide-y divide-line overflow-hidden">
                  {r.processos.map((p) => <LinhaDoProcesso key={p.id} processo={p} prazo={r.prazos.find((x) => x.processoId === p.id)} />)}
                </ul>
              ) : <p className={VAZIO_LEVE}>Nenhum processo ligado a este cliente.</p>}
            </Secao>

            <Secao titulo="Prazos em aberto" contagem={r.prazos.length} voz={r.prazos.length ? "Do mais próximo para o mais distante." : undefined}>
              {r.prazos.length ? (
                <ul className="card divide-y divide-line">
                  {r.prazos.map((p) => <LinhaDoPrazo key={p.id} prazo={p} />)}
                </ul>
              ) : <p className={VAZIO_LEVE}>Nenhum prazo em aberto nos processos deste cliente.</p>}
            </Secao>

            <TarefasDoCliente ids={idsDosProcessos} />
          </div>

          <aside className="min-w-0 space-y-5 @3xl/demo:space-y-6">
            <PublicacoesRecentes processos={r.processos} />

            <section className="card p-4 @3xl/demo:p-5">
              <h3 className="eyebrow">A receber</h3>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <div className="min-w-0"><dt className="text-caption text-muted">Em aberto</dt><dd className="mono mt-0.5 font-semibold text-ink">{moeda(r.totalEmAberto)}</dd></div>
                <div className="min-w-0"><dt className="text-caption text-muted">Vencido</dt><dd className={`mono mt-0.5 font-semibold ${r.totalVencido > 0 ? "text-danger" : "text-ink"}`}>{moeda(r.totalVencido)}</dd></div>
              </dl>
              {r.pendentes.length - r.vencidos.length > 0 && <p className="hint mt-2"><span className="mono tabular">{r.pendentes.length - r.vencidos.length}</span> a vencer</p>}
              <button type="button" className={`btn-link mt-1 min-h-10 ${FOCO}`} onClick={() => setAba("financeiro")}>Ver o financeiro do cliente</button>
            </section>

            <section className="card p-4 @3xl/demo:p-5">
              <h3 className="eyebrow">Observações</h3>
              <p className="mt-2 whitespace-pre-wrap text-small text-ink-2">{c.observacao}</p>
              <button type="button" className={`btn-link mt-1 min-h-10 ${FOCO}`} onClick={() => setAba("anotacoes")}>Ver anotações</button>
            </section>
          </aside>
        </div>
      )}

      {aba === "atendimentos" && (
        <Secao titulo="Atendimentos e agenda" contagem={eventos.length} voz="Atendimentos, audiências e perícias ligados a este cliente ou aos processos dele."
          acao={<button type="button" className="btn-primary h-10 px-3" aria-haspopup="dialog" onClick={() => setRetornoAberto(true)}><CalendarPlus size={16} strokeWidth={1.5} aria-hidden />Agendar retorno</button>}>
          {eventos.length ? (
            <div className="card divide-y divide-line">
              {([["Próximos", eventos.filter((e) => e.data >= hoje)], ["Anteriores", eventos.filter((e) => e.data < hoje).reverse()]] as const).map(([rotulo, lista]) => lista.length > 0 && (
                <div key={rotulo} className="px-4 py-4 @3xl/demo:px-5">
                  <h4 className="eyebrow mb-2">{rotulo}</h4>
                  <ul className="space-y-3">
                    {lista.map((e) => <LinhaDoEvento key={e.id} evento={e} />)}
                  </ul>
                </div>
              ))}
            </div>
          ) : <p className={VAZIO_LEVE}>Nada marcado com este cliente. Audiências e atendimentos ligados a ele ou aos processos dele aparecem aqui.</p>}
          <p className="hint mt-3">
            <button type="button" className={`btn-link min-h-10 ${FOCO}`} onClick={() => ir("agenda")}>Abrir a agenda do escritório</button>
          </p>
        </Secao>
      )}

      {aba === "financeiro" && <FinanceiroDoCliente resumo={r} />}

      {aba === "anotacoes" && <Anotacoes cliente={c} notas={notas} aoMudar={setNotas} />}

      <DialogoDeRetorno aberto={retornoAberto} aoFechar={() => setRetornoAberto(false)} cliente={c} processos={r.processos} />
    </div>
  );
}

function LinhaDeContato({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 @3xl/demo:px-5">
      <dt className="w-24 shrink-0 text-small text-muted">{rotulo}</dt>
      <dd className="min-w-0 flex-1 basis-40 text-ui text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** "Editar contato" + menu "Mais ações do cliente" (juntar, exportar, excluir): tudo responde com o aviso da demonstração. */
function MenuDeAcoes({ aberto, aoAlternar, aoEditar, aoEscolher }: { aberto: boolean; aoAlternar: (aberto: boolean) => void; aoEditar: () => void; aoEscolher: () => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const noTeclado = usePrenderFoco(menu, aberto, () => aoAlternar(false));
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => { if (!caixa.current?.contains(e.target as Node)) aoAlternar(false); };
    document.addEventListener("pointerdown", fora);
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto, aoAlternar]);
  const itens: { rotulo: string; icone: LucideIcon; perigo?: boolean }[] = [
    { rotulo: "Juntar com outro cliente…", icone: Merge },
    { rotulo: "Exportar dados do titular", icone: Download },
    { rotulo: "Excluir cliente…", icone: Trash2, perigo: true },
  ];
  return (
    <div ref={caixa} className="relative flex flex-wrap items-center gap-2 @3xl/demo:justify-end">
      <button type="button" className="btn-primary h-10 px-3" onClick={aoEditar}><Pencil size={16} strokeWidth={1.5} aria-hidden />Editar contato</button>
      <button type="button" className="btn-ghost size-10 p-0" aria-label="Mais ações do cliente" aria-haspopup="menu" aria-expanded={aberto} onClick={() => aoAlternar(!aberto)}>
        <MoreHorizontal size={18} strokeWidth={1.5} aria-hidden />
      </button>
      {aberto && (
        <div ref={menu} role="menu" aria-label="Mais ações do cliente" tabIndex={-1} onKeyDown={noTeclado}
          className="app-pop absolute left-0 top-full z-[2] mt-2 w-64 max-w-full rounded-[14px] border border-line bg-sheet p-1 shadow-overlay outline-none @3xl/demo:left-auto @3xl/demo:right-0 @3xl/demo:max-w-none">
          {itens.map(({ rotulo, icone: Icone, perigo }) => (
            <button key={rotulo} type="button" role="menuitem" onClick={() => { aoAlternar(false); aoEscolher(); }}
              className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-ui hover:bg-sunken ${FOCO} ${perigo ? "text-danger" : "text-ink"}`}>
              <Icone size={16} strokeWidth={1.5} aria-hidden className="shrink-0" />{rotulo}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LinhaDoProcesso({ processo: p, prazo }: { processo: Processo; prazo?: Prazo }) {
  const { ir } = useDemo();
  const meta = [`Cliente como ${p.polo === "autor" ? "autor" : "réu"}`, p.area, p.tribunal, p.fase].join(" · ");
  return (
    <li className="relative flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 transition-quick hover:bg-sunken/60 @3xl/demo:px-5 @3xl/demo:py-3.5">
      <div className="min-w-0 flex-1 basis-56">
        <button type="button" onClick={() => ir({ tela: "processos", id: p.id })}
          className={`block max-w-full rounded-sm text-left text-ui font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline ${FOCO}`}>
          {tituloDoProcesso(p)}
        </button>
        <Cnj numero={p.cnj} className="mt-0.5 block" />
        <span className="mt-0.5 block text-caption text-muted">{meta}</span>
      </div>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-2 @3xl/demo:justify-end">
        {p.status !== "ativo" && <Etiqueta>{ROTULO_DO_STATUS_DO_PROCESSO[p.status]}</Etiqueta>}
        {prazo ? (
          <>
            <span className="min-w-0 max-w-[24ch] truncate" title={prazo.titulo}>{prazo.ato}</span>
            <SeloDoPrazo prazo={prazo} comData />
            {prazo.status === "sugerido" && <span className="text-warn-700">a confirmar</span>}
          </>
        ) : <span className="text-muted">sem prazo aberto</span>}
      </span>
    </li>
  );
}

function LinhaDoPrazo({ prazo: p }: { prazo: Prazo }) {
  const { dados, ir, avisar, concluirPrazo, confirmarPrazo } = useDemo();
  const processo = dados.processos.find((x) => x.id === p.processoId);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 @3xl/demo:px-5">
      <div className="min-w-0 flex-1 basis-56">
        <button type="button" onClick={() => ir({ tela: "agenda", id: p.id })}
          className={`flex min-h-10 max-w-full items-center rounded-sm text-left text-ui text-ink [overflow-wrap:anywhere] hover:underline @3xl/demo:min-h-0 ${FOCO}`}>
          {p.titulo}
        </button>
        {processo && (
          <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })} aria-label={`Abrir o processo ${formatarCNJ(processo.cnj)}`}
            className={`flex min-h-10 max-w-full items-center rounded-sm text-left hover:underline @3xl/demo:mt-0.5 @3xl/demo:min-h-0 ${FOCO}`}>
            <Cnj numero={processo.cnj} className="text-muted" />
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SeloDoPrazo prazo={p} comData />
        {p.status === "sugerido" ? (
          <>
            <span className="text-small text-warn-700">a confirmar</span>
            {p.publicacaoId && (
              <>
                <button type="button" className="btn-ghost h-10 px-3" onClick={() => ir({ tela: "publicacoes", id: p.publicacaoId })}>Ver publicação</button>
                <button type="button" className="btn-brand h-10 px-3"
                  onClick={() => { confirmarPrazo(p.id); avisar(`Prazo confirmado na agenda: ${p.ato}, até ${dataCurta(p.dataFatal)}.`); }}>
                  Confirmar
                </button>
              </>
            )}
          </>
        ) : (
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => { concluirPrazo(p.id); avisar(`Prazo concluído: ${p.titulo}.`); }}>
            <Check size={16} strokeWidth={1.5} aria-hidden />Concluir
          </button>
        )}
      </div>
    </li>
  );
}

function TarefasDoCliente({ ids }: { ids: Set<string> }) {
  const { dados, hoje, ir } = useDemo();
  const tarefas: Tarefa[] = dados.tarefas
    .filter((t) => !!t.processoId && ids.has(t.processoId) && t.coluna !== "concluido")
    .sort((a, b) => (a.vencimento ?? "9999").localeCompare(b.vencimento ?? "9999"));
  return (
    <Secao titulo="Tarefas em aberto" contagem={tarefas.length}>
      {tarefas.length ? (
        <ul className="card divide-y divide-line">
          {tarefas.map((t) => {
            const processo = dados.processos.find((p) => p.id === t.processoId);
            const atrasada = !!t.vencimento && t.vencimento < hoje;
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 @3xl/demo:px-5">
                <div className="min-w-0 flex-1 basis-56">
                  <button type="button" onClick={() => ir({ tela: "board", id: t.id })}
                    className={`flex min-h-10 max-w-full items-center rounded-sm text-left text-ui text-ink [overflow-wrap:anywhere] hover:underline @3xl/demo:min-h-0 ${FOCO}`}>
                    {t.titulo}
                  </button>
                  {processo && <Cnj numero={processo.cnj} className="mt-0.5 block text-muted" />}
                </div>
                <span className="flex items-center gap-2 text-small">
                  {t.nova && <Etiqueta cor="brand">Nova</Etiqueta>}
                  {t.vencimento
                    ? <span className={atrasada ? "font-semibold text-danger" : "text-ink-2"}>{atrasada ? "venceu" : "até"} <span className="mono tabular">{dataCurta(t.vencimento)}</span></span>
                    : <span className="text-muted">sem data</span>}
                  <Avatar pessoa={pessoaDe(dados, t.responsavelId)} />
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className={VAZIO_LEVE}>Nenhuma tarefa em aberto para este cliente.</p>}
    </Secao>
  );
}

function PublicacoesRecentes({ processos }: { processos: Processo[] }) {
  const { dados, ir } = useDemo();
  const publicacoes: Publicacao[] = processos
    .flatMap((p) => publicacoesDoProcesso(dados, p.id))
    .sort((a, b) => b.disponibilizadaEm.localeCompare(a.disponibilizadaEm) || a.id.localeCompare(b.id))
    .slice(0, 5);
  return (
    <Secao titulo="Publicações recentes" contagem={publicacoes.length}>
      {publicacoes.length ? (
        <ul className="space-y-2">
          {publicacoes.map((p) => {
            const processo = processos.find((x) => x.id === p.processoId);
            return (
              <li key={p.id}>
                <button type="button" onClick={() => ir({ tela: "publicacoes", id: p.id })}
                  className={`card block w-full px-4 py-3 text-left transition-quick hover:bg-sunken/60 ${FOCO}`}>
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-ui font-semibold text-ink">{ROTULO_DA_CATEGORIA[p.categoria]}</span>
                    <span className="mono shrink-0 text-caption tabular text-muted">{dataCurta(p.disponibilizadaEm)}</span>
                  </span>
                  <span className="mt-0.5 block text-small text-ink-2 [overflow-wrap:anywhere]">{p.titulo}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                    <span className={p.lida ? "" : "font-semibold text-brand-700"}>{p.lida ? "Lida" : "Nova"}</span>
                    <span aria-hidden>·</span>
                    <span>{p.tribunal}</span>
                    {processo && <><span aria-hidden>·</span><span className="mono [overflow-wrap:anywhere]">{formatarCNJ(processo.cnj)}</span></>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className={VAZIO_LEVE}>{processos.length ? "Nenhuma publicação nos processos deste cliente." : "As publicações aparecem quando houver processo ligado."}</p>}
    </Secao>
  );
}

function LinhaDoEvento({ evento: e }: { evento: Evento }) {
  const { dados, ir } = useDemo();
  const Icone = ICONE_DO_EVENTO[e.tipo];
  const processo = dados.processos.find((p) => p.id === e.processoId);
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700"><Icone size={16} strokeWidth={1.5} aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button type="button" onClick={() => ir({ tela: "agenda", id: e.id })}
            className={`inline-flex min-h-10 max-w-full items-center rounded-sm text-left text-ui font-semibold text-ink [overflow-wrap:anywhere] hover:underline @3xl/demo:min-h-0 ${FOCO}`}>
            {e.titulo}
          </button>
          {e.status === "sugerido" && <Etiqueta cor="warn">A confirmar</Etiqueta>}
        </div>
        <p className="mt-0.5 text-caption text-muted">
          {ROTULO_DO_TIPO_DE_EVENTO[e.tipo]} · <span className="mono tabular">{dataCompleta(e.data)}</span>, às {horaCurta(e.hora)} · {e.modalidade === "virtual" ? <><Video size={12} strokeWidth={1.75} aria-hidden className="mb-0.5 inline" /> virtual</> : "presencial"}
        </p>
        <p className="mt-0.5 text-small text-ink-2 [overflow-wrap:anywhere]">{e.local}</p>
        {e.observacao && <p className="mt-0.5 text-small text-ink-2 [overflow-wrap:anywhere]">{e.observacao}</p>}
        {processo && (
          <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })} aria-label={`Abrir o processo ${formatarCNJ(processo.cnj)}`}
            className={`mt-0.5 inline-flex min-h-10 max-w-full items-center rounded-sm text-left hover:underline @3xl/demo:min-h-0 ${FOCO}`}>
            <Cnj numero={processo.cnj} className="text-muted" />
          </button>
        )}
      </div>
      <Avatar pessoa={pessoaDe(dados, e.responsavelId)} className="mt-0.5" />
    </li>
  );
}

/** "Agendar retorno": cria de verdade um cartão no Board (adicionarTarefa), ligado ao processo escolhido. */
function DialogoDeRetorno({ aberto, aoFechar, cliente, processos }: { aberto: boolean; aoFechar: () => void; cliente: Cliente; processos: Processo[] }) {
  const { hoje, avisar, adicionarTarefa } = useDemo();
  const [assunto, setAssunto] = useState("");
  const [processoId, setProcessoId] = useState(processos[0]?.id ?? "");
  const [dias, setDias] = useState(2);
  const idForm = useId();
  const fechar = () => { setAssunto(""); setProcessoId(processos[0]?.id ?? ""); setDias(2); aoFechar(); };
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const texto = assunto.trim();
    if (!texto) return;
    const vencimento = somarDias(hoje, dias);
    adicionarTarefa(`Retorno a ${cliente.nome}: ${texto}`, { descricao: `Combinado no atendimento de ${dataCurta(hoje)}.`, processoId: processoId || undefined, vencimento });
    fechar();
    avisar(`Retorno criado no Board, em A fazer, para ${dataCurta(vencimento)}.`);
  };
  return (
    <Dialogo aberto={aberto} aoFechar={fechar} titulo="Agendar retorno" descricao={`Vira um cartão no Board para ninguém esquecer de responder ${cliente.nome}.`}
      rodape={<>
        <button type="button" className="btn-ghost h-10 px-3" onClick={fechar}>Cancelar</button>
        <button type="submit" form={idForm} className="btn-primary h-10 px-3" disabled={!assunto.trim()}>Criar retorno</button>
      </>}>
      <form id={idForm} onSubmit={enviar} className="space-y-4">
        <div>
          <label className="label" htmlFor={`${idForm}-assunto`}>O que ficou combinado</label>
          <input id={`${idForm}-assunto`} data-foco-inicial className="input mt-1 h-10 w-full" value={assunto} maxLength={70} autoComplete="off"
            onChange={(e) => setAssunto(e.target.value)} placeholder="Ex.: enviar o resumo da audiência" />
        </div>
        {processos.length > 0 && (
          <div>
            <label className="label" htmlFor={`${idForm}-processo`}>Processo</label>
            <select id={`${idForm}-processo`} className="input mt-1 h-10 w-full" value={processoId} onChange={(e) => setProcessoId(e.target.value)}>
              {processos.map((p) => <option key={p.id} value={p.id}>{formatarCNJ(p.cnj)} · {p.parteContraria}</option>)}
              <option value="">Sem processo</option>
            </select>
            <p className="hint mt-1">Com processo, o retorno aparece também em Tarefas em aberto, nesta ficha.</p>
          </div>
        )}
        <fieldset>
          <legend className="label">Para quando</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {([[0, "Hoje"], [2, "Em 2 dias"], [7, "Em 1 semana"]] as const).map(([n, rotulo]) => (
              <button key={n} type="button" aria-pressed={dias === n} onClick={() => setDias(n)}
                className={`inline-flex h-10 items-center rounded-lg border px-3 text-ui transition-quick ${FOCO} ${dias === n ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken"}`}>
                {rotulo}
              </button>
            ))}
          </div>
        </fieldset>
      </form>
    </Dialogo>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Aba Financeiro                                                                                           */
/* ------------------------------------------------------------------------------------------------------- */

function FinanceiroDoCliente({ resumo: r }: { resumo: Resumo }) {
  const { dados, hoje, ir, avisar, marcarRecebido } = useDemo();
  const c = r.cliente;
  const ano = hoje.slice(0, 4);
  const todos = lancamentosDoCliente(dados, c.id);
  const recebidos = todos.filter((l) => l.tipo === "receita" && l.status === "pago").sort((a, b) => (b.pagoEm ?? "").localeCompare(a.pagoEm ?? ""));
  const recebidoNoAno = soma(recebidos.filter((l) => l.pagoEm?.slice(0, 4) === ano));
  const despesas = todos.filter((l) => l.tipo === "despesa").sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const nada = todos.length === 0;

  const cartao = (rotulo: string, valor: number, dica: ReactNode, alerta = false) => (
    <div className={`card min-w-0 p-4 @3xl/demo:p-5 ${alerta ? "border-deadline-critical-line bg-deadline-critical-bg" : ""}`}>
      <p className="eyebrow">{rotulo}</p>
      <p className={`mono mt-1.5 text-title-3 font-semibold ${alerta ? "text-danger" : "text-ink"}`}>{moeda(valor)}</p>
      <p className="hint">{dica}</p>
    </div>
  );
  const quantos = (n: number) => <><span className="mono tabular">{n}</span> {plural(n, "lançamento", "lançamentos")}</>;
  const descricao = (l: Lancamento) => {
    const processo = dados.processos.find((p) => p.id === l.processoId);
    return (
      <div className="min-w-0 flex-1 basis-48">
        <button type="button" onClick={() => ir({ tela: "financeiro", id: l.id })}
          className={`flex min-h-10 max-w-full items-center rounded-sm text-left text-ui text-ink [overflow-wrap:anywhere] hover:underline @3xl/demo:min-h-0 ${FOCO}`}>
          {l.descricao}
        </button>
        <span className="mt-0.5 block text-caption text-muted">{l.categoria} · {l.forma}{processo ? <> · <span className="mono [overflow-wrap:anywhere]">{formatarCNJ(processo.cnj)}</span></> : null}</span>
      </div>
    );
  };

  return (
    <div className="space-y-5 @3xl/demo:space-y-6">
      <Secao titulo="Financeiro do cliente" voz="O que este cliente deve, o que já pagou neste ano e o que saiu de custas."
        acao={<button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}><Plus size={16} strokeWidth={1.5} aria-hidden />Novo lançamento</button>}>
        <div className="grid grid-cols-1 gap-3 @3xl/demo:grid-cols-3">
          {cartao("Em aberto", r.totalEmAberto, quantos(r.pendentes.length))}
          {cartao("Vencido", r.totalVencido, quantos(r.vencidos.length), r.vencidos.length > 0)}
          {cartao("Recebido neste ano", recebidoNoAno, <>Desde <span className="mono tabular">01/01/{ano}</span></>)}
        </div>
      </Secao>

      {nada ? (
        <EstadoVazio titulo={`Nada a receber nem a pagar de ${c.nome}.`} descricao="Quando houver contrato, valor a receber ou custas deste cliente, aparece aqui." />
      ) : (
        <>
          <Secao titulo="A receber" contagem={r.pendentes.length}>
            {r.pendentes.length ? (
              <ul className="card divide-y divide-line">
                {r.pendentes.map((l) => {
                  const situacao = situacaoDoLancamento(dados, l);
                  const vencido = situacao === "atrasado";
                  return (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 @3xl/demo:px-5">
                      {descricao(l)}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className={`whitespace-nowrap text-caption ${vencido ? "font-semibold text-danger" : situacao === "vence_hoje" ? "font-semibold text-warn-700" : "text-muted"}`}>
                          {situacao === "vence_hoje" ? "vence hoje" : <>{vencido ? "venceu" : "vence"} <span className="mono tabular">{dataCurta(l.vencimento)}</span></>}
                        </span>
                        <strong className="mono text-data font-semibold text-ink">{moeda(l.valor)}</strong>
                        <button type="button" className="btn-ghost h-10 px-3" onClick={() => { marcarRecebido(l.id); avisar(`Recebimento registrado: ${moeda(l.valor)} de ${c.nome}.`); }}>
                          <Check size={16} strokeWidth={1.5} aria-hidden />Marcar recebido
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : <p className={VAZIO_LEVE}>Nada em aberto para este cliente.</p>}
          </Secao>

          <Secao titulo="Recebidos" contagem={recebidos.length}>
            {recebidos.length ? (
              <ul className="card divide-y divide-line">
                {recebidos.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 @3xl/demo:px-5">
                    {descricao(l)}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="whitespace-nowrap text-caption text-muted">recebido em <span className="mono tabular">{dataCurta(l.pagoEm ?? l.vencimento)}</span></span>
                      <strong className="mono text-data font-semibold text-ink">{moeda(l.valor)}</strong>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className={VAZIO_LEVE}>Nenhum recebimento deste cliente ainda.</p>}
          </Secao>

          {despesas.length > 0 && (
            <Secao titulo="Custas e despesas dos processos" contagem={despesas.length}>
              <ul className="card divide-y divide-line">
                {despesas.map((l) => {
                  const situacao = situacaoDoLancamento(dados, l);
                  return (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 @3xl/demo:px-5">
                      {descricao(l)}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Etiqueta cor={situacao === "pago" ? "success" : situacao === "atrasado" ? "danger" : situacao === "vence_hoje" ? "warn" : "stone"}>{ROTULO_DA_SITUACAO_DO_LANCAMENTO[situacao]}</Etiqueta>
                        <span className="whitespace-nowrap text-caption text-muted"><span className="mono tabular">{dataCurta(l.pagoEm ?? l.vencimento)}</span></span>
                        <strong className="mono text-data font-semibold text-ink">{moeda(l.valor)}</strong>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Secao>
          )}
        </>
      )}

      <p className="hint"><button type="button" className={`btn-link min-h-10 ${FOCO}`} onClick={() => ir("financeiro")}>Abrir no financeiro</button></p>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Aba Anotações                                                                                            */
/* ------------------------------------------------------------------------------------------------------- */

function Anotacoes({ cliente, notas, aoMudar }: { cliente: Cliente; notas: Nota[]; aoMudar: (notas: Nota[]) => void }) {
  const { dados, hoje, avisar } = useDemo();
  const [texto, setTexto] = useState("");
  const idCampo = useId();
  const voce = dados.equipe.find((p) => p.voce) ?? dados.equipe[0];
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const t = texto.trim();
    if (!t) return;
    aoMudar([{ id: (notas[0]?.id ?? 0) + 1, texto: t }, ...notas]);
    setTexto("");
    avisar("Anotação guardada só nesta ficha aberta. Na sua conta ela fica salva para a equipe.", "info");
  };
  return (
    <div className="max-w-3xl space-y-5">
      <Secao titulo="Anotações internas" contagem={notas.length} voz="Só a equipe vê. Uma anotação por registro, com autor e data.">
        <form onSubmit={enviar} className="card p-4 @3xl/demo:p-5">
          <label className="label" htmlFor={idCampo}>Nova anotação</label>
          <textarea id={idCampo} className="input mt-1 min-h-24 w-full" value={texto} maxLength={600} onChange={(e) => setTexto(e.target.value)}
            placeholder={`Ex.: ${cliente.nome.split(" ")[0]} ligou pedindo notícias do processo.`} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="hint min-w-0 flex-1 basis-48">Na demonstração, a anotação some ao sair desta ficha.</p>
            <button type="submit" className="btn-primary h-10 px-3" disabled={!texto.trim()}>Anotar</button>
          </div>
        </form>
        {notas.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {notas.map((n) => (
              <li key={n.id} className="card flex items-start gap-3 px-4 py-3">
                <Avatar pessoa={voce} className="mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-caption text-muted">{voce.tratamento} · hoje, <span className="mono tabular">{dataCurta(hoje)}</span></p>
                  <p className="mt-0.5 whitespace-pre-wrap text-body text-ink [overflow-wrap:anywhere]">{n.texto}</p>
                </div>
                <button type="button" aria-label="Remover anotação" className="btn-ghost size-10 shrink-0 p-0" onClick={() => aoMudar(notas.filter((x) => x.id !== n.id))}>
                  <Trash2 size={16} strokeWidth={1.5} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className={`${VAZIO_LEVE} mt-3`}>Nenhuma anotação ainda. Registre aqui o que foi conversado com o cliente.</p>}
      </Secao>

      <Secao titulo="Observações do cadastro">
        <p className="card whitespace-pre-wrap px-4 py-4 text-body text-ink-2 @3xl/demo:px-5">{cliente.observacao}</p>
      </Secao>
    </div>
  );
}
