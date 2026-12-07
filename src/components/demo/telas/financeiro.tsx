"use client";
/**
 * Tela "Financeiro" da demonstração: visão do mês, a receber e a pagar, com detalhe do lançamento em gaveta e
 * baixa ("marcar como recebido") pelo contexto. Espelha a tela real (src/app/app/(shell)/financeiro/page.tsx).
 * Regras do CONTRATO DAS TELAS (tipos.ts): só variantes de container, nada preso à janela, relógio = dados.hoje.
 */
import { useId, useMemo, useState } from "react";
import { BarChart3, Check, FileText, Plus, Receipt, Search, Send, Wallet } from "lucide-react";
import { useDemo } from "@/components/demo/contexto";
import {
  CabecalhoDaTela, Campo, Cnj, Dialogo, EstadoVazio, Etiqueta, Gaveta, SeloDePrazo,
  ROTULO_DA_SITUACAO_DO_LANCAMENTO, clienteDe, dataCompleta, dataCurta, dataRelativa, diferencaEmDias, mesCurto, mesPorExtenso,
  moeda, processoDe, resumoFinanceiro, semAcento, serieMensal, situacaoDoLancamento, tituloDoProcesso,
} from "@/components/demo/pecas";
import { AVISO_SO_NA_CONTA, type DadosDemo, type Lancamento, type MesDaSerie } from "@/components/demo/tipos";

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

type AbaId = "mes" | "receber" | "pagar";
const ABAS: readonly { id: AbaId; rotulo: string }[] = [
  { id: "mes", rotulo: "Visão do mês" },
  { id: "receber", rotulo: "A receber" },
  { id: "pagar", rotulo: "A pagar" },
];
const ehAba = (v: string | undefined): v is AbaId => v === "mes" || v === "receber" || v === "pagar";

const primeiraMaiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const titulos = (n: number) => (n === 1 ? "1 título" : `${n} títulos`);
const soma = (lista: Lancamento[]) => lista.reduce((s, l) => s + l.valor, 0);

/* ------------------------------------------------------------------------------------------------------- */
/* Peças pequenas                                                                                           */
/* ------------------------------------------------------------------------------------------------------- */

function Kpi({ rotulo, valor, tom = "text-ink", sub }: { rotulo: string; valor: number; tom?: string; sub?: string }) {
  return (
    <div className="card flex min-w-0 flex-col p-4 @3xl/demo:p-5">
      <p className="eyebrow">{rotulo}</p>
      <p className={`mono mt-2 text-[1.0625rem] leading-7 font-semibold tracking-[-0.02em] [overflow-wrap:anywhere] @3xl/demo:mt-2.5 @3xl/demo:text-[1.25rem] @3xl/demo:leading-8 ${tom}`}>{moeda(valor)}</p>
      {sub && <p className="mt-1 text-caption font-normal text-muted">{sub}</p>}
    </div>
  );
}

/** Selo de situação: pago em verde da marca, atrasado no tom crítico, vence hoje no tom "próximo". */
function Situacao({ dados, lancamento }: { dados: DadosDemo; lancamento: Lancamento }) {
  const s = situacaoDoLancamento(dados, lancamento);
  if (s === "pago") return <Etiqueta cor="brand" icone={Check}>{lancamento.tipo === "receita" ? "Recebido" : "Pago"}</Etiqueta>;
  if (s === "atrasado") return <SeloDePrazo tom="critical">{ROTULO_DA_SITUACAO_DO_LANCAMENTO[s]}</SeloDePrazo>;
  if (s === "vence_hoje") return <SeloDePrazo tom="soon">{ROTULO_DA_SITUACAO_DO_LANCAMENTO[s]}</SeloDePrazo>;
  return <Etiqueta>{ROTULO_DA_SITUACAO_DO_LANCAMENTO[s]}</Etiqueta>;
}

/** Mini gráfico de barras (entradas x saídas por mês), com tabela equivalente para leitor de tela. */
function MiniGrafico({ serie, atual }: { serie: MesDaSerie[]; atual: string }) {
  const max = Math.max(1, ...serie.flatMap((s) => [s.receita, s.despesa]));
  const H = 80, W = 24, GAP = 14;
  const largura = serie.length * (W * 2 + GAP) - GAP;
  return (
    <figure className="card min-w-0 p-4">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted">
        <span className="text-ui text-ink">Últimos {serie.length} meses</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-2 rounded-sm bg-brand" />Entradas</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-2 rounded-sm bg-danger/70" />Saídas</span>
      </figcaption>
      <svg viewBox={`0 0 ${largura} ${H + 18}`} className="h-28 w-full" aria-hidden="true">
        {serie.map((s, i) => {
          const x = i * (W * 2 + GAP);
          const he = Math.round((s.receita / max) * H), hs = Math.round((s.despesa / max) * H);
          return (
            <g key={s.mes}>
              <rect x={x} y={H - Math.max(he, 1)} width={W} height={Math.max(he, 1)} rx={3} className="fill-brand" opacity={s.mes === atual ? 1 : 0.55} />
              <rect x={x + W} y={H - Math.max(hs, 1)} width={W} height={Math.max(hs, 1)} rx={3} className="fill-danger" opacity={s.mes === atual ? 0.8 : 0.4} />
              <text x={x + W} y={H + 14} textAnchor="middle" className="fill-muted" fontSize={12} fontWeight={s.mes === atual ? 600 : 400}>{mesCurto(s.mes)}</text>
            </g>
          );
        })}
      </svg>
      <div className="sr-only">
        <table>
          <caption>Entradas e saídas por mês</caption>
          <thead><tr><th>Mês</th><th>Entradas</th><th>Saídas</th></tr></thead>
          <tbody>{serie.map((s) => <tr key={s.mes}><td>{mesPorExtenso(s.mes)}</td><td>{moeda(s.receita)}</td><td>{moeda(s.despesa)}</td></tr>)}</tbody>
        </table>
      </div>
    </figure>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Tela                                                                                                     */
/* ------------------------------------------------------------------------------------------------------- */

export function TelaFinanceiro() {
  const { dados, hoje, rota, ir, fecharDetalhe, avisar, marcarRecebido } = useDemo();
  const resumo = useMemo(() => resumoFinanceiro(dados), [dados]);
  const [baixaId, setBaixaId] = useState<string | null>(null);

  const aberto = rota.id ? dados.lancamentos.find((l) => l.id === rota.id) : undefined;
  // Sem aba na rota: quem chega por um lançamento cai na aba dele; senão, na visão do mês.
  const aba: AbaId = ehAba(rota.aba) ? rota.aba : aberto ? (aberto.tipo === "receita" ? "receber" : "pagar") : "mes";
  const aPagarQtd = dados.lancamentos.filter((l) => l.tipo === "despesa" && l.status === "pendente" && l.vencimento < hoje).length;
  const selos: Record<AbaId, number> = { mes: 0, receber: resumo.quantidadeAtrasada, pagar: aPagarQtd };

  const abrir = (id: string) => ir({ tela: "financeiro", id, aba });
  const emBaixa = baixaId ? dados.lancamentos.find((l) => l.id === baixaId) : undefined;
  const confirmarBaixa = () => {
    if (!emBaixa) return;
    marcarRecebido(emBaixa.id);
    avisar(emBaixa.tipo === "receita" ? `Recebimento de ${moeda(emBaixa.valor)} registrado.` : `Pagamento de ${moeda(emBaixa.valor)} registrado.`);
    setBaixaId(null);
  };

  return (
    <>
      <CabecalhoDaTela titulo="Financeiro"
        subtitulo={<>{primeiraMaiuscula(mesPorExtenso(hoje))} · honorários, contas do escritório e despesas de processos.</>}
        acoes={<>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar("Relatórios e exportação ficam na conta de verdade. Aqui os números são fictícios.", "info")}>
            <BarChart3 size={16} strokeWidth={1.5} aria-hidden />Relatórios
          </button>
          <button type="button" className="btn-primary h-10 px-3" onClick={() => avisar(AVISO_SO_NA_CONTA, "info")}>
            <Plus size={16} strokeWidth={1.5} aria-hidden />Novo lançamento
          </button>
        </>} />

      <nav aria-label="Seções do financeiro" className="mb-5 flex flex-wrap gap-1 border-b border-line">
        {ABAS.map((a) => {
          const ativa = a.id === aba;
          return (
            <button key={a.id} type="button" aria-current={ativa ? "page" : undefined} onClick={() => ir({ tela: "financeiro", aba: a.id })}
              className={`-mb-px inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-ui outline-none focus-visible:bg-sunken focus-visible:text-ink ${ativa ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"}`}>
              {a.rotulo}
              {selos[a.id] > 0 && (
                <span className="badge tabular border-danger/30 bg-danger-50 px-1.5 text-danger-700" aria-label={selos[a.id] === 1 ? "1 atrasado" : `${selos[a.id]} atrasados`}>{selos[a.id]}</span>
              )}
            </button>
          );
        })}
      </nav>

      {aba === "mes" && <VisaoDoMes abrir={abrir} />}
      {aba === "receber" && <Titulos key="receber" tipo="receita" abrir={abrir} baixar={setBaixaId} />}
      {aba === "pagar" && <Titulos key="pagar" tipo="despesa" abrir={abrir} baixar={setBaixaId} />}

      <Detalhe lancamento={aberto} aoFechar={fecharDetalhe} baixar={setBaixaId} />
      <Gaveta aberta={!!rota.id && !aberto} aoFechar={fecharDetalhe} titulo="Lançamento não encontrado"
        rodape={<button type="button" data-foco-inicial className="btn-ghost h-10 px-3" onClick={fecharDetalhe}>Voltar para o financeiro</button>}>
        <p className="text-small text-ink-2">Este lançamento não existe nesta demonstração.</p>
      </Gaveta>

      <Dialogo aberto={!!emBaixa} aoFechar={() => setBaixaId(null)}
        titulo={emBaixa?.tipo === "despesa" ? "Registrar pagamento" : "Registrar recebimento"}
        descricao={emBaixa?.descricao}
        rodape={<>
          <button type="button" className="btn-ghost h-10 px-3" onClick={() => setBaixaId(null)}>Cancelar</button>
          <button type="button" data-foco-inicial className="btn-primary h-10 px-3" onClick={confirmarBaixa}>
            <Check size={16} strokeWidth={1.5} aria-hidden />{emBaixa?.tipo === "despesa" ? "Confirmar pagamento" : "Confirmar recebimento"}
          </button>
        </>}>
        {emBaixa && (
          <>
            <dl className="grid grid-cols-2 gap-3">
              <Campo rotulo="Valor" valor={<span className="mono font-semibold">{moeda(emBaixa.valor)}</span>} />
              <Campo rotulo={emBaixa.tipo === "despesa" ? "Pago em" : "Recebido em"} valor={<><span className="mono">{dataCompleta(hoje)}</span> (hoje)</>} />
              <Campo rotulo="Forma" valor={emBaixa.forma} />
              <Campo rotulo="Vencimento" valor={<span className="mono">{dataCompleta(emBaixa.vencimento)}</span>} />
            </dl>
            <p className="hint mt-4">{emBaixa.tipo === "despesa"
              ? "A conta sai de A pagar e entra nas saídas do mês."
              : "O título sai de A receber e entra no recebido do mês. Na conta de verdade, o recibo é gerado na hora."}</p>
          </>
        )}
      </Dialogo>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Visão do mês                                                                                             */
/* ------------------------------------------------------------------------------------------------------- */

function VisaoDoMes({ abrir }: { abrir: (id: string) => void }) {
  const { dados, hoje, ir, avisar } = useDemo();
  const idVenc = useId(), idReceb = useId();
  const mes = hoje.slice(0, 7);
  const resumo = useMemo(() => resumoFinanceiro(dados), [dados]);
  const serie = useMemo(() => serieMensal(dados), [dados]);
  const { vencimentos, recebimentos, pendentes } = useMemo(() => {
    const receitas = dados.lancamentos.filter((l) => l.tipo === "receita");
    return {
      vencimentos: receitas.filter((l) => l.vencimento.slice(0, 7) === mes).sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.id.localeCompare(b.id)),
      recebimentos: receitas.filter((l) => l.status === "pago" && l.pagoEm?.slice(0, 7) === mes).sort((a, b) => (b.pagoEm ?? "").localeCompare(a.pagoEm ?? "") || a.id.localeCompare(b.id)),
      pendentes: receitas.filter((l) => l.status === "pendente"),
    };
  }, [dados, mes]);
  const aPagar = dados.lancamentos.filter((l) => l.tipo === "despesa" && l.status === "pendente");
  const previsto = soma(vencimentos);
  const emAbertoNoMes = soma(vencimentos.filter((l) => l.status === "pendente"));

  return (
    <div className="space-y-5 @3xl/demo:space-y-6">
      <h3 className="text-title-3 text-ink">{primeiraMaiuscula(mesPorExtenso(mes))}</h3>

      <div className="app-escada grid grid-cols-2 gap-3 @3xl/demo:grid-cols-4">
        <Kpi rotulo="Recebido no mês" valor={resumo.recebidoNoMes} tom="text-brand-700" />
        <Kpi rotulo="Previsto no mês" valor={previsto} sub={emAbertoNoMes ? `${moeda(emAbertoNoMes)} ainda em aberto` : "Nada em aberto"} />
        <Kpi rotulo="Saídas do mês" valor={resumo.despesasDoMes} tom="text-danger" sub="Contas e despesas de processos" />
        <Kpi rotulo="Resultado do mês" valor={resumo.saldoDoMes} tom={resumo.saldoDoMes < 0 ? "text-danger" : "text-ink"} />
      </div>

      <div className="grid grid-cols-1 gap-3 @3xl/demo:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] @3xl/demo:gap-4">
        <MiniGrafico serie={serie} atual={mes} />
        <section className="card min-w-0 p-4 @3xl/demo:p-5" aria-label="Em aberto">
          <h3 className="text-overline text-ink-2">Em aberto</h3>
          <ul className="mt-2 divide-y divide-line">
            {([
              { rotulo: "Total a receber", sub: titulos(pendentes.length), valor: resumo.aReceber, tom: "text-ink", aba: "receber" },
              { rotulo: "Vencido", sub: resumo.quantidadeAtrasada ? titulos(resumo.quantidadeAtrasada) : "Nada vencido", valor: resumo.atrasado, tom: resumo.atrasado ? "text-danger" : "text-ink", aba: "receber" },
              { rotulo: "Contas a pagar", sub: titulos(aPagar.length), valor: resumo.aPagar, tom: "text-ink", aba: "pagar" },
            ] as const).map((linha) => (
              <li key={linha.rotulo}>
                <button type="button" onClick={() => ir({ tela: "financeiro", aba: linha.aba })} className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-sm py-2 text-left hover:bg-sunken/60 ${FOCO}`}>
                  <span className="min-w-0">
                    <span className="block text-ui font-normal text-ink">{linha.rotulo}</span>
                    <span className="block text-caption text-muted">{linha.sub}</span>
                  </span>
                  <span className={`mono shrink-0 text-[1.0625rem] leading-7 font-semibold tracking-[-0.02em] ${linha.tom}`}>{moeda(linha.valor)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 @3xl/demo:grid-cols-2">
        <section className="card min-w-0 p-4 @3xl/demo:p-5" aria-labelledby={idVenc}>
          <h3 id={idVenc} className="text-overline text-ink-2">Vencimentos do mês{vencimentos.length ? <span className="mono font-medium tracking-normal text-muted"> · {vencimentos.length}</span> : null}</h3>
          <p className="mb-2 mt-1 text-small text-muted">O que deve entrar, dia a dia.</p>
          {vencimentos.length ? (
            <ul className="app-escada divide-y divide-line">
              {vencimentos.map((l) => (
                <li key={l.id}>
                  <button type="button" onClick={() => abrir(l.id)} className={`flex min-h-11 w-full items-start gap-2 rounded-sm py-2.5 text-left hover:bg-sunken/60 ${FOCO}`}>
                    <span className="mono text-data w-11 shrink-0 pt-px text-muted">{dataCurta(l.vencimento)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ui font-normal text-ink">{l.descricao}</span>
                      <span className="block truncate text-small text-muted">{clienteDe(dados, l.clienteId ?? "")?.nome ?? "Sem cliente"}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="mono text-data font-medium text-ink">{moeda(l.valor)}</span>
                      <Situacao dados={dados} lancamento={l} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="rounded-[14px] border border-dashed border-line px-4 py-4 text-small text-muted">Nada vence neste mês.</p>}
          <p className="mt-3"><button type="button" className="btn-link min-h-10" onClick={() => ir({ tela: "financeiro", aba: "receber" })}>Ver todos em A receber</button></p>
        </section>

        <section className="card min-w-0 p-4 @3xl/demo:p-5" aria-labelledby={idReceb}>
          <h3 id={idReceb} className="text-overline text-ink-2">Recebimentos do mês{recebimentos.length ? <span className="mono font-medium tracking-normal text-muted"> · {recebimentos.length}</span> : null}</h3>
          <p className="mb-2 mt-1 text-small text-muted">O que já entrou, com recibo.</p>
          {recebimentos.length ? (
            <ul className="app-escada divide-y divide-line">
              {recebimentos.map((l) => (
                <li key={l.id} className="flex items-center gap-2">
                  <button type="button" onClick={() => abrir(l.id)} className={`flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 rounded-sm py-2 text-left hover:bg-sunken/60 ${FOCO}`}>
                    <span className="mono text-data w-11 shrink-0 text-muted">{dataCurta(l.pagoEm ?? l.vencimento)}</span>
                    <span className="min-w-0 flex-1 basis-32">
                      <span className="block truncate text-ui font-normal text-ink">{l.descricao}</span>
                      <span className="block truncate text-small text-muted">{clienteDe(dados, l.clienteId ?? "")?.nome ?? "Sem cliente"} · {l.forma}</span>
                    </span>
                    <span className="mono text-data ml-auto shrink-0 font-medium text-brand-700">{moeda(l.valor)}</span>
                  </button>
                  <button type="button" className="btn-link inline-flex min-h-10 shrink-0 items-center px-1 text-small" aria-label={`Recibo de ${l.descricao}`}
                    onClick={() => avisar("O recibo em PDF é gerado na conta de verdade. Aqui os dados são fictícios.", "info")}>Recibo</button>
                </li>
              ))}
            </ul>
          ) : <p className="rounded-[14px] border border-dashed border-line px-4 py-4 text-small text-muted">Nenhum recebimento registrado neste mês.</p>}
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* A receber / A pagar                                                                                      */
/* ------------------------------------------------------------------------------------------------------- */

type SituacaoDoFiltro = "abertos" | "avencer" | "hoje" | "vencidos" | "pagos" | "todos";

function Titulos({ tipo, abrir, baixar }: { tipo: "receita" | "despesa"; abrir: (id: string) => void; baixar: (id: string) => void }) {
  const { dados, hoje, ir, avisar } = useDemo();
  const receita = tipo === "receita";
  const [situacao, setSituacao] = useState<SituacaoDoFiltro>("abertos");
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("");
  const [clienteId, setClienteId] = useState("");
  const idTitulo = useId();

  const resumo = useMemo(() => resumoFinanceiro(dados), [dados]);
  const doTipo = useMemo(() => dados.lancamentos.filter((l) => l.tipo === tipo), [dados.lancamentos, tipo]);
  const categorias = useMemo(() => [...new Set(doTipo.map((l) => l.categoria))].sort((a, b) => a.localeCompare(b, "pt-BR")), [doTipo]);
  const clientes = useMemo(() => dados.clientes.filter((c) => doTipo.some((l) => l.clienteId === c.id)), [dados.clientes, doTipo]);

  const lista = useMemo(() => {
    const q = semAcento(busca.trim());
    return doTipo.filter((l) => {
      const s = situacaoDoLancamento(dados, l);
      if (situacao === "abertos" && s === "pago") return false;
      if (situacao === "avencer" && s !== "a_vencer") return false;
      if (situacao === "hoje" && s !== "vence_hoje") return false;
      if (situacao === "vencidos" && s !== "atrasado") return false;
      if (situacao === "pagos" && s !== "pago") return false;
      if (categoria && l.categoria !== categoria) return false;
      if (clienteId && l.clienteId !== clienteId) return false;
      if (!q) return true;
      const processo = processoDe(dados, l.processoId ?? "");
      const alvo = semAcento([l.descricao, l.categoria, clienteDe(dados, l.clienteId ?? "")?.nome ?? "", processo?.cnj ?? "", processo ? tituloDoProcesso(processo) : ""].join(" "));
      return alvo.includes(q);
    }).sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.id.localeCompare(b.id));
  }, [doTipo, dados, situacao, busca, categoria, clienteId]);

  const filtrosAtivos = situacao !== "abertos" || !!busca.trim() || !!categoria || !!clienteId;
  const limpar = () => { setSituacao("abertos"); setBusca(""); setCategoria(""); setClienteId(""); };
  const somaValor = soma(lista);
  const somaPago = soma(lista.filter((l) => l.status === "pago"));
  const somaAberto = somaValor - somaPago;

  const pendentes = doTipo.filter((l) => l.status === "pendente");
  const vencidos = pendentes.filter((l) => l.vencimento < hoje);
  const reembolsos = pendentes.filter((l) => l.categoria === "Reembolso de custas");
  const rotuloDaBaixa = receita ? "Receber" : "Pagar";
  const quando = (l: Lancamento) => (l.status === "pago" && l.pagoEm ? `${receita ? "recebido" : "pago"} ${dataRelativa(l.pagoEm, hoje)}` : `${l.vencimento < hoje ? "venceu" : "vence"} ${dataRelativa(l.vencimento, hoje)}`);

  const situacoes: [SituacaoDoFiltro, string][] = [
    ["abertos", "Em aberto"], ["avencer", "A vencer"], ["hoje", "Vencem hoje"], ["vencidos", "Vencidos"], ["pagos", receita ? "Recebidos" : "Pagos"], ["todos", "Todos"],
  ];

  const vinculos = (l: Lancamento) => {
    const cliente = clienteDe(dados, l.clienteId ?? "");
    const processo = processoDe(dados, l.processoId ?? "");
    if (!cliente && !processo) return <span className="text-small text-muted">Escritório</span>;
    return (
      <span className="flex min-w-0 flex-col items-start @3xl/demo:gap-0.5">
        {cliente && (
          <button type="button" onClick={() => ir({ tela: "clientes", id: cliente.id })} className={`inline-flex min-h-10 max-w-full items-center rounded-sm text-left text-small text-ink-2 underline-offset-4 @3xl/demo:min-h-0 [overflow-wrap:anywhere] hover:text-ink hover:underline ${FOCO}`}>{cliente.nome}</button>
        )}
        {processo && (
          <button type="button" onClick={() => ir({ tela: "processos", id: processo.id })} aria-label={`Abrir o processo ${processo.cnj}`} className={`inline-flex min-h-10 max-w-full items-center rounded-sm text-left underline-offset-4 hover:underline @3xl/demo:min-h-0 ${FOCO}`}><Cnj numero={processo.cnj} className="text-[0.75rem]" /></button>
        )}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {receita ? (
        <div className="app-escada grid grid-cols-2 gap-3 @3xl/demo:grid-cols-4">
          <Kpi rotulo="A receber" valor={resumo.aReceber} sub={titulos(pendentes.length)} />
          <Kpi rotulo="Vencido" valor={resumo.atrasado} tom={resumo.atrasado ? "text-danger" : "text-ink"} sub={vencidos.length ? titulos(vencidos.length) : "Nada vencido"} />
          <Kpi rotulo="Reembolsos em aberto" valor={soma(reembolsos)} />
          <Kpi rotulo="Recebido no mês" valor={resumo.recebidoNoMes} tom="text-brand-700" />
        </div>
      ) : (
        <div className="app-escada grid grid-cols-2 gap-3 @3xl/demo:grid-cols-3">
          <Kpi rotulo="A pagar" valor={resumo.aPagar} sub={titulos(pendentes.length)} />
          <Kpi rotulo="Vencido" valor={soma(vencidos)} tom={vencidos.length ? "text-danger" : "text-ink"} sub={vencidos.length ? titulos(vencidos.length) : "Nada vencido"} />
          <div className="col-span-2 @3xl/demo:col-span-1"><Kpi rotulo="Pago no mês" valor={resumo.despesasDoMes} /></div>
        </div>
      )}

      <div role="search" aria-label="Filtrar lançamentos" className={`card grid grid-cols-1 gap-3 p-4 ${receita ? "@3xl/demo:grid-cols-4" : "@3xl/demo:grid-cols-3"}`}>
        <label className="min-w-0 text-sm font-medium text-ink">Situação
          <select value={situacao} onChange={(e) => setSituacao(e.target.value as SituacaoDoFiltro)} className="input mt-1">
            {situacoes.map(([k, r]) => <option key={k} value={k}>{r}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">Descrição
          <span className="relative mt-1 block">
            <Search size={16} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} className="input pl-9" placeholder="Buscar…" />
          </span>
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">Tipo
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className="input mt-1">
            <option value="">Todos os tipos</option>
            {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        {receita && (
          <label className="min-w-0 text-sm font-medium text-ink">Cliente
            <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className="input mt-1">
              <option value="">Todos os clientes</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 id={idTitulo} className="text-heading text-ink">{receita ? "Títulos a receber" : "Contas a pagar"} <span className="mono text-small font-medium text-muted">{lista.length}</span></h3>
          <p className="mt-0.5 text-small text-muted" aria-live="polite">
            {titulos(lista.length)} · valor <span className="mono">{moeda(somaValor)}</span> · {receita ? "recebido" : "pago"} <span className="mono">{moeda(somaPago)}</span> · <strong className="font-semibold text-ink">em aberto <span className="mono">{moeda(somaAberto)}</span></strong>
          </p>
        </div>
        {filtrosAtivos && <button type="button" className="btn-ghost h-10 shrink-0 px-3" onClick={limpar}>Limpar filtros</button>}
      </div>

      {lista.length === 0 ? (
        <EstadoVazio icone={Wallet}
          titulo={filtrosAtivos ? "Nenhum lançamento com esses filtros" : receita ? "Nada em aberto para receber" : "Nenhuma conta em aberto"}
          descricao={filtrosAtivos ? "Mude a situação, a busca ou o tipo para ver outros lançamentos." : receita ? "Tudo o que venceu já foi recebido." : "Tudo o que venceu já foi pago."}
          acao={filtrosAtivos
            ? <button type="button" className="btn-ghost h-10 px-3" onClick={limpar}>Limpar filtros</button>
            : <button type="button" className="btn-ghost h-10 px-3" onClick={() => setSituacao("todos")}>Ver todos</button>} />
      ) : (
        <>
          {/* Computador: tabela */}
          <div className="card hidden max-w-full overflow-x-auto @3xl/demo:block">
            <table className="data-table" aria-labelledby={idTitulo}>
              <thead>
                <tr>
                  <th scope="col">Descrição</th>
                  <th scope="col">Cliente / processo</th>
                  <th scope="col">Vencimento</th>
                  <th scope="col">Situação</th>
                  <th scope="col" className="text-right">Valor</th>
                  <th scope="col"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {lista.map((l) => (
                  <tr key={l.id}>
                    <th scope="row" className="max-w-[14rem]">
                      <button type="button" onClick={() => abrir(l.id)} className={`rounded-sm text-left font-medium text-ink underline-offset-4 [overflow-wrap:anywhere] hover:underline ${FOCO}`}>{l.descricao}</button>
                      <span className="mt-0.5 block text-caption font-normal text-muted">{l.categoria} · {l.forma}</span>
                    </th>
                    <td className="max-w-[15rem]">{vinculos(l)}</td>
                    <td className="whitespace-nowrap">
                      <span className="mono text-data text-ink">{dataCompleta(l.vencimento)}</span>
                      <span className="block text-caption text-muted">{quando(l)}</span>
                    </td>
                    <td><Situacao dados={dados} lancamento={l} /></td>
                    <td className="mono whitespace-nowrap text-right font-medium text-ink">{moeda(l.valor)}</td>
                    <td className="whitespace-nowrap text-right">
                      {l.status === "pendente"
                        ? <button type="button" className="btn-ghost h-9 px-3" onClick={() => baixar(l.id)} aria-label={`${rotuloDaBaixa}: ${l.descricao}`}><Check size={16} strokeWidth={1.5} aria-hidden />{rotuloDaBaixa}</button>
                        : receita
                          ? <button type="button" className="btn-link px-1 py-2 text-small" aria-label={`Recibo de ${l.descricao}`} onClick={() => avisar("O recibo em PDF é gerado na conta de verdade. Aqui os dados são fictícios.", "info")}>Recibo</button>
                          : <span className="text-caption text-muted">Quitado</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular: cartões */}
          <ul className="app-escada space-y-3 @3xl/demo:hidden" aria-labelledby={idTitulo}>
            {lista.map((l) => (
              <li key={l.id} className="card p-4">
                <div className="flex items-start justify-between gap-3">
                  <button type="button" onClick={() => abrir(l.id)} className={`min-h-10 min-w-0 flex-1 rounded-sm text-left ${FOCO}`}>
                    <span className="block text-ui text-ink [overflow-wrap:anywhere]">{l.descricao}</span>
                    <span className="mt-0.5 block text-caption text-muted">{l.categoria} · {l.forma}</span>
                  </button>
                  <span className="mono text-data shrink-0 pt-0.5 font-semibold text-ink">{moeda(l.valor)}</span>
                </div>
                <div className="mt-2 min-w-0">{vinculos(l)}</div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Situacao dados={dados} lancamento={l} />
                  <span className="text-small text-muted"><span className="mono">{dataCurta(l.vencimento)}</span> · {quando(l)}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {l.status === "pendente"
                    ? <button type="button" className="btn-ghost h-10 flex-1 px-3" onClick={() => baixar(l.id)} aria-label={`${rotuloDaBaixa}: ${l.descricao}`}><Check size={16} strokeWidth={1.5} aria-hidden />{receita ? "Marcar como recebido" : "Marcar como pago"}</button>
                    : receita && <button type="button" className="btn-ghost h-10 flex-1 px-3" aria-label={`Recibo de ${l.descricao}`} onClick={() => avisar("O recibo em PDF é gerado na conta de verdade. Aqui os dados são fictícios.", "info")}><Receipt size={16} strokeWidth={1.5} aria-hidden />Recibo</button>}
                  <button type="button" className="btn-ghost h-10 px-3" onClick={() => abrir(l.id)} aria-label={`Ver detalhes de ${l.descricao}`}>Detalhes</button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {receita && <p className="hint">Cobrança recorrente ou parcelada? Na conta de verdade, um contrato de honorários gera as parcelas sozinho.</p>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------- */
/* Detalhe do lançamento (gaveta)                                                                           */
/* ------------------------------------------------------------------------------------------------------- */

function Detalhe({ lancamento: l, aoFechar, baixar }: { lancamento: Lancamento | undefined; aoFechar: () => void; baixar: (id: string) => void }) {
  const { dados, hoje, ir, avisar } = useDemo();
  if (!l) return null;
  const receita = l.tipo === "receita";
  const cliente = clienteDe(dados, l.clienteId ?? "");
  const processo = processoDe(dados, l.processoId ?? "");
  const s = situacaoDoLancamento(dados, l);
  const atraso = s === "atrasado" ? diferencaEmDias(l.vencimento, hoje) : 0;
  const elo = `min-h-10 rounded-sm text-left text-ink underline underline-offset-4 [overflow-wrap:anywhere] hover:text-brand-700 ${FOCO}`;

  return (
    <Gaveta aberta aoFechar={aoFechar} titulo={l.descricao} subtitulo={`${receita ? "Receita" : "Despesa"} · ${l.categoria}`}
      rodape={l.status === "pendente" ? (
        <>
          {receita && (
            <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar("Na demonstração a cobrança não é enviada. Crie sua conta para usar de verdade.", "info")}>
              <Send size={16} strokeWidth={1.5} aria-hidden />Enviar cobrança
            </button>
          )}
          <button type="button" data-foco-inicial className="btn-primary h-10 px-3" onClick={() => baixar(l.id)}>
            <Check size={16} strokeWidth={1.5} aria-hidden />{receita ? "Marcar como recebido" : "Marcar como pago"}
          </button>
        </>
      ) : receita ? (
        <button type="button" className="btn-ghost h-10 px-3" onClick={() => avisar("O recibo em PDF é gerado na conta de verdade. Aqui os dados são fictícios.", "info")}>
          <FileText size={16} strokeWidth={1.5} aria-hidden />Ver recibo
        </button>
      ) : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`mono text-[1.5rem] leading-8 font-semibold tracking-[-0.02em] ${s === "pago" && receita ? "text-brand-700" : "text-ink"}`}>{moeda(l.valor)}</p>
        <Situacao dados={dados} lancamento={l} />
      </div>
      {atraso > 0 && (
        <p className="mt-3 rounded-lg border border-deadline-critical-line bg-deadline-critical-bg px-3 py-2 text-small text-deadline-critical">
          Venceu há {atraso === 1 ? "1 dia" : `${atraso} dias`}. {receita ? "Vale um lembrete ao cliente." : "Confira se a conta já foi paga."}
        </p>
      )}

      <dl className="mt-5 grid grid-cols-1 gap-4 @3xl/demo:grid-cols-2">
        <Campo rotulo="Vencimento" valor={<><span className="mono">{dataCompleta(l.vencimento)}</span> <span className="text-muted">({dataRelativa(l.vencimento, hoje)})</span></>} />
        <Campo rotulo={receita ? "Recebido em" : "Pago em"} valor={l.pagoEm ? <span className="mono">{dataCompleta(l.pagoEm)}</span> : <span className="text-muted">Ainda não</span>} />
        <Campo rotulo="Tipo" valor={l.categoria} />
        <Campo rotulo="Forma" valor={l.forma} />
        <Campo rotulo="Cliente" className="@3xl/demo:col-span-2" valor={cliente
          ? <button type="button" className={elo} onClick={() => ir({ tela: "clientes", id: cliente.id })}>{cliente.nome}</button>
          : <span className="text-muted">Sem cliente (conta do escritório)</span>} />
        <Campo rotulo="Processo" className="@3xl/demo:col-span-2" valor={processo ? (
          <button type="button" className={`block ${elo} no-underline hover:underline`} onClick={() => ir({ tela: "processos", id: processo.id })} aria-label={`Abrir o processo ${processo.cnj}`}>
            <span className="block text-small text-ink">{tituloDoProcesso(processo)}</span>
            <Cnj numero={processo.cnj} />
          </button>
        ) : <span className="text-muted">Sem processo vinculado</span>} />
      </dl>

      <p className="hint mt-5">{l.status === "pago"
        ? l.pagoEm && l.pagoEm.slice(0, 7) !== hoje.slice(0, 7)
          ? receita ? `Recebido em ${mesPorExtenso(l.pagoEm)}: entrou no resultado daquele mês.` : `Pago em ${mesPorExtenso(l.pagoEm)}: entrou nas saídas daquele mês.`
          : receita ? "Este valor já entrou no recebido do mês." : "Esta conta já está nas saídas do mês."
        : receita ? "Ao marcar como recebido, o título sai de A receber e o resumo do mês é atualizado." : "Ao marcar como pago, a conta sai de A pagar e entra nas saídas do mês."}</p>
    </Gaveta>
  );
}
