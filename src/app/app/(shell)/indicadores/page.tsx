import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "@/components/link";
import { AlarmClock, BarChart3, CalendarRange, CheckCircle2, Download, Inbox, Info, Timer, TriangleAlert, Hourglass } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { Empty, PageHeader, SectionHeader } from "@/components/app/bits";
import { segTrilho, SegLink } from "../processos/visual";
import { membrosDoEscritorio } from "../processos/membros";
import { SEM_OAB } from "../publicacoes/_lib/lista";
import {
  PERIODOS, FAIXAS_PRAZO, duracaoLegivel, lerPeriodo, linhasPorPessoa, linhasPorTribunal, percentual, rotuloTribunal,
  totalEncerrados, diasEntre, diaBR, type Tempo,
} from "@/lib/indicadores";
import { carregarIndicadores, carregarPrazosFuturos, resolverQuem, SEMANAS_FUTURAS } from "./dados";
import { NumeroQueConta } from "@/components/app/numero-que-conta";
import { BarraPrazos, BarrasIdade, BarrasPorSemana, Kpi, SerieDiaria, TabelaRolavel } from "./graficos";

export const metadata: Metadata = { title: "Indicadores" };

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const TH = "px-3 py-2 text-left text-caption font-semibold text-ink-2 whitespace-nowrap";
const THN = "px-3 py-2 text-right text-caption font-semibold text-ink-2 whitespace-nowrap";
const TD = "px-3 py-2 text-small text-ink";
const TDN = "px-3 py-2 text-right font-mono text-small tabular-nums text-ink whitespace-nowrap";

/** "5 h (média 8 h)" — mediana na frente: um caso esquecido não distorce. */
const tempoCelula = (t: Tempo) => (t.qtd ? duracaoLegivel(t.mediana_h) : "—");

/** Trilho de período/pessoa: no celular cada segmento ganha 40px de altura (o indicador deslizante mede a aba e acompanha). */
const TRILHO = `${segTrilho} max-sm:[&>a]:min-h-10`;
/** Link de texto com alvo de toque de 40px no celular. */
const LINK_TEXTO = "btn-link max-sm:inline-flex max-sm:min-h-10 max-sm:items-center";
/** Número "para ler" que leva à caixa já filtrada. */
const LINK_NUMERO = "rounded-sm font-semibold text-warn-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const RISCO = "font-semibold text-danger";
/** Nome na tabela "Por pessoa" que abre os números só daquela pessoa. */
const LINK_PESSOA = "rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

type ItemCartao = { rotulo: string; valor: ReactNode; classe?: string };

/** Uma linha das tabelas largas como cartão (celular): nome em cima, números em duas colunas, os de risco primeiro. */
function CartaoLinha({ titulo, mono = false, itens, rodape, hrefTitulo, rotuloHref }: {
  titulo: string; mono?: boolean; itens: ItemCartao[]; rodape?: ReactNode; hrefTitulo?: string; rotuloHref?: string;
}) {
  return (
    <li className="card min-w-0 p-3.5">
      <p className={`break-words text-ui text-ink ${mono ? "font-mono" : ""}`}>
        {hrefTitulo
          ? <Link href={hrefTitulo} aria-label={rotuloHref} className={`${LINK_PESSOA} inline-flex min-h-10 max-w-full items-center`}>{titulo}</Link>
          : titulo}
      </p>
      <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-small">
        {itens.map((i) => (
          <div key={i.rotulo} className="flex min-w-0 items-baseline justify-between gap-2">
            <dt className="min-w-0 text-ink-2">{i.rotulo}</dt>
            <dd className={`shrink-0 font-mono tabular-nums ${i.classe || "text-ink"}`}>{i.valor}</dd>
          </div>
        ))}
      </dl>
      {rodape ? <p className="mt-1.5 text-small">{rodape}</p> : null}
    </li>
  );
}

export default async function IndicadoresPage({ searchParams }: { searchParams: Promise<{ dias?: string; quem?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireOffice();
  const podeEquipe = await can(ctx, "indicadores.ver");
  const dias = lerPeriodo(sp.dias);
  const membrosP = membrosDoEscritorio(ctx.supabase, ctx.office.id, ctx.user.id);
  // Outra pessoa só para quem vê a equipe e só se o id for de um membro do escritório (conferido em resolverQuem).
  const { equipe, pessoa, outro } = await resolverQuem(ctx, typeof sp.quem === "string" ? sp.quem : null, podeEquipe, membrosP);
  const [{ dados: d, erro }, membros, futuros] = await Promise.all([
    carregarIndicadores(ctx, { dias, pessoa }),
    membrosP,
    carregarPrazosFuturos(ctx, { pessoa }),
  ]);
  const quemAtual = equipe ? "equipe" : outro ? outro.id : "eu";
  const ehMembro = new Set(membros.map((m) => m.id));
  const nomes = new Map(membros.map((m) => [m.id, m.id === ctx.user.id ? `${m.nome} (você)` : m.nome]));
  const nome = (uid: string | null) => (!uid ? "Sem responsável" : nomes.get(uid) ?? "Saiu da equipe");
  const href = (q: { dias?: number; quem?: string }) => {
    const p = new URLSearchParams();
    const dd = q.dias ?? dias;
    if (dd !== 30) p.set("dias", String(dd));
    const qq = q.quem ?? quemAtual;
    if (podeEquipe && qq !== "equipe") p.set("quem", qq);
    const s = p.toString();
    return `/app/indicadores${s ? `?${s}` : ""}`;
  };
  const csvHref = `/app/indicadores/csv?${new URLSearchParams({ dias: String(dias), ...(equipe ? {} : { quem: quemAtual }) }).toString()}`;
  /** Link "ver só os números desta pessoa" (linhas da tabela Por pessoa); sem link para quem saiu ou "Sem responsável". */
  const hrefPessoa = (uid: string | null) => (uid && ehMembro.has(uid) ? href({ quem: uid === ctx.user.id ? "eu" : uid }) : undefined);
  const rotuloPessoa = (uid: string | null) => `Ver só os números de ${uid ? nomes.get(uid) ?? "" : ""}`;

  const cabecalho = (
    <PageHeader title="Indicadores" overline={equipe ? "Toda a equipe" : outro ? `Números de ${outro.nome}` : "Seus números"}
      sub="Onde está o risco de perder prazo: quanto tempo as publicações esperam, como os prazos são cumpridos e o que está parado na caixa." />
  );

  const filtros = (
    <div className="-mt-4 mb-6 space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Período" className={TRILHO} data-abas="pilula">
          {PERIODOS.map((n) => <SegLink key={n} href={href({ dias: n })} atual={n === dias}>{n} dias</SegLink>)}
        </nav>
        {podeEquipe && (
          <nav aria-label="De quem" className={TRILHO} data-abas="pilula">
            <SegLink href={href({ quem: "equipe" })} atual={equipe}>Equipe</SegLink>
            <SegLink href={href({ quem: "eu" })} atual={!equipe && !outro}>Só eu</SegLink>
            {outro && <SegLink href={href({})} atual><span className="max-w-28 truncate sm:max-w-48">{outro.curto}</span></SegLink>}
          </nav>
        )}
        {d && (
          <a href={csvHref} className="btn-ghost ml-auto min-h-11 px-3" download title="Exportar CSV" aria-label="Exportar CSV">
            <Download size={16} aria-hidden /><span className="max-sm:sr-only">Exportar CSV</span>
          </a>
        )}
      </div>
      {d && (
        <p className="flex items-center gap-1.5 text-small text-muted">
          <CalendarRange size={14} aria-hidden className="shrink-0" />
          De <span className="font-mono tabular-nums">{dmy(d.desde)}</span> a <span className="font-mono tabular-nums">{dmy(d.ate)}</span>
        </p>
      )}
    </div>
  );

  if (!d) {
    return (
      <div>
        {cabecalho}
        {filtros}
        <div role="alert" className="card flex gap-3 border-danger/30 bg-danger-50 p-5 text-small text-ink">
          <TriangleAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-danger" />
          <p>{erro ?? "Não foi possível calcular os indicadores agora."}</p>
        </div>
      </div>
    );
  }

  const encerrados = totalEncerrados(d.prazos);
  const pctFolga = percentual(d.prazos.folga, encerrados);
  const idadeMaisAntiga = d.caixa.mais_antiga ? diasEntre(diaBR(d.caixa.mais_antiga) ?? d.hoje, d.hoje) : null;
  const pessoas = equipe ? linhasPorPessoa(d) : [];
  const tribunais = linhasPorTribunal(d);
  const semDados = !d.chegaram && !d.triagem.qtd && !d.confirmacao.qtd && !encerrados && !d.prazos.em_aberto && !d.caixa.total;
  const faixasTabela = FAIXAS_PRAZO.filter((f) => f.key !== "em_aberto" && f.key !== "sem_data");
  // Celular: as faixas de risco vêm primeiro no cartão; as demais ficam no fim.
  const ehRisco = (k: string) => k === "vencido" || k === "nao_confirmado";
  const faixasCartao = [...faixasTabela.filter((f) => ehRisco(f.key)), ...faixasTabela.filter((f) => !ehRisco(f.key))];
  const itensFaixa = (c: Record<string, number>, quais: typeof faixasTabela): ItemCartao[] =>
    quais.map((f) => ({ rotulo: f.curta, valor: c[f.key], classe: ehRisco(f.key) && c[f.key] ? RISCO : "" }));
  const maiorPeriodo = PERIODOS[PERIODOS.length - 1];
  // Atalho dos vencidos: a agenda lista de hoje em diante, então o que já venceu não aparece lá.
  // Quem mostra confirmados sem baixa com a data passada é o "Atenção agora" do Hoje.
  const vencidosHref = "/app/hoje";
  const caixaDoTribunal = (t: string) => `/app/publicacoes?${new URLSearchParams({ trib: t }).toString()}`;

  const avisos = (
    <>
      {outro && (
        <p className="mb-4 flex gap-2 text-small text-ink-2">
          <Info size={15} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">Só os números de {outro.nome}: publicações que essa pessoa triou, prazos que confirmou ou dos quais é responsável e a caixa das OABs que acompanha.</span>
        </p>
      )}
      {!equipe && !outro && (
        <p className="mb-4 flex gap-2 text-small text-ink-2">
          <Info size={15} aria-hidden className="mt-0.5 shrink-0" />
          {podeEquipe
            ? "Só os seus números: publicações que você triou, prazos que você confirmou ou dos quais é responsável e a caixa das OABs que você acompanha."
            : "Você vê os seus números: publicações que você triou, prazos que você confirmou ou dos quais é responsável e a caixa das OABs que você acompanha. Os números da equipe ficam com os sócios."}
        </p>
      )}
      {d.parcial && (
        <p role="note" className="mb-4 flex gap-2 rounded-lg border border-warn/40 bg-warn-50 p-3 text-small text-ink">
          <TriangleAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-warn" />
          Há muitos registros no período e a conta foi feita com uma parte deles. Os números ficam completos depois da atualização do banco.
        </p>
      )}
    </>
  );

  // Prazos em aberto daqui em diante: não segue o seletor de período (a seção avisa). Some se a consulta falhar.
  const totalFuturos = futuros ? futuros.confirmados + futuros.sugeridos : 0;
  const agendaHref = equipe ? "/app/agenda" : `/app/agenda?resp=${outro ? outro.id : "meus"}`;
  // A agenda filtra só pelo responsável; o quadro também conta o prazo sem responsável para quem o confirmou.
  const semRespFuturos = !equipe && futuros ? futuros.semResponsavel : 0;
  const avisoParcialFuturos = futuros?.parcial
    ? <p className="mt-2 text-caption text-muted">Há muitos prazos em aberto e a conta foi feita com uma parte deles.</p>
    : null;
  const prazosFuturos = futuros ? (
    <section aria-labelledby="ind-futuros" className="card mt-6 p-4 sm:p-5">
      <SectionHeader id="ind-futuros" title="Prazos em aberto por semana" count={totalFuturos}
        voice={`Daqui em diante, pela semana da data fatal, nas próximas ${SEMANAS_FUTURAS} semanas. Este quadro não segue o período escolhido acima.`} />
      {totalFuturos ? (
        <>
          <BarrasPorSemana semanas={futuros.semanas} confirmados={futuros.confirmados} sugeridos={futuros.sugeridos} />
          {avisoParcialFuturos}
          {semRespFuturos > 0 ? (
            <>
              <p className="mt-3 text-small text-ink-2">
                {semRespFuturos === 1 ? "1 destes prazos está sem responsável e entra" : `${semRespFuturos} destes prazos estão sem responsável e entram`} {outro ? `na conta de ${outro.nome}` : "na sua conta"} por causa da confirmação. O filtro por responsável da agenda não mostra {semRespFuturos === 1 ? "esse prazo" : "esses prazos"}.
              </p>
              <p className="mt-1 flex flex-wrap gap-x-4 text-small">
                <Link href="/app/agenda" className={LINK_TEXTO}>Ver todos os prazos na agenda</Link>
                {totalFuturos > semRespFuturos && <Link href={agendaHref} className={LINK_TEXTO}>{outro ? "Ver só os que têm essa pessoa como responsável" : "Ver só os que têm você como responsável"}</Link>}
              </p>
            </>
          ) : <p className="mt-3 text-small max-sm:mt-1.5"><Link href={agendaHref} className={LINK_TEXTO}>Ver os prazos na agenda</Link></p>}
        </>
      ) : (
        <>
          <p className="text-small text-muted">{futuros.parcial ? `Nenhum prazo em aberto encontrado até aqui nas próximas ${SEMANAS_FUTURAS} semanas.` : `Nenhum prazo em aberto com data fatal nas próximas ${SEMANAS_FUTURAS} semanas.`}</p>
          {avisoParcialFuturos}
        </>
      )}
    </section>
  ) : null;

  const comoCalculamos = (
    <details className="card mt-8 p-4 sm:p-5 text-small text-ink-2">
      {/* leading-10 no celular: 40px de alvo sem trocar o display (o marcador do summary continua aparecendo) */}
      <summary className="cursor-pointer rounded-sm text-ui text-ink max-sm:leading-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Como calculamos</summary>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 max-sm:mt-1">
        <li><strong className="font-semibold text-ink">Chegada</strong>: quando a publicação entrou no Advogando.</li>
        <li><strong className="font-semibold text-ink">Triagem</strong>: a primeira vez em que uma pessoa marcou a publicação como lida, sem providência ou descartada. O que uma regra da caixa arquivou sozinha não conta.</li>
        <li><strong className="font-semibold text-ink">Até confirmar</strong>: da chegada da publicação até alguém confirmar o prazo dela.</li>
        <li>Mostramos a <strong className="font-semibold text-ink">mediana</strong> (o valor do meio): um caso esquecido não distorce o número. A média aparece ao lado.</li>
        <li><strong className="font-semibold text-ink">Com folga</strong>: baixa antes da data fatal e até a meta interna (sem meta, 2 dias antes ou mais). <strong className="font-semibold text-ink">No limite</strong>: na véspera ou no dia.</li>
        <li><strong className="font-semibold text-ink">Vencidos sem baixa</strong>: confirmados, com a data fatal já passada e sem registro de cumprimento. Pode ser só a baixa que faltou: confira.</li>
        <li>Prazos contam para o responsável; sem responsável, para quem confirmou.</li>
      </ul>
    </details>
  );

  // Período sem movimento: em vez de cartões e gráficos vazios, um bloco só, com saída.
  // Com prazo a confirmar a tela normal continua: esse número é de risco e só aparece nos cartões.
  if (semDados && !d.aConfirmar) {
    const saidas = [
      dias !== maiorPeriodo ? <Link key="p" href={href({ dias: maiorPeriodo })} className="btn-ghost min-h-10 px-3">Ver os últimos {maiorPeriodo} dias</Link> : null,
      podeEquipe && !equipe ? <Link key="e" href={href({ quem: "equipe" })} className="btn-ghost min-h-10 px-3">Ver a equipe</Link> : null,
    ].filter(Boolean);
    return (
      <div>
        {cabecalho}
        {filtros}
        {avisos}
        <Empty icon={BarChart3} title="Sem movimento neste período" action={saidas.length ? saidas : undefined}>
          Os indicadores aparecem conforme as publicações chegam e os prazos são confirmados.
        </Empty>
        {(totalFuturos > 0 || futuros?.parcial) && prazosFuturos}
        {comoCalculamos}
      </div>
    );
  }

  return (
    <div>
      {cabecalho}
      {filtros}
      {avisos}

      <dl className="app-escada mb-8 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
        <Kpi titulo="Até a triagem" icone={<Timer size={15} />} valor={duracaoLegivel(d.triagem.mediana_h)}
          detalhe={d.triagem.qtd ? <>Mediana de {d.triagem.qtd} publicaç{d.triagem.qtd === 1 ? "ão" : "ões"} · média {duracaoLegivel(d.triagem.media_h)}</> : "Nenhuma triagem no período"} />
        <Kpi titulo="Até confirmar o prazo" icone={<Hourglass size={15} />} valor={duracaoLegivel(d.confirmacao.mediana_h)}
          {...(d.aConfirmar ? { href: "/app/publicacoes?f=prazo", rotuloHref: "abrir as publicações com prazo a confirmar" } : {})}
          detalhe={<>{d.confirmacao.qtd ? <>Mediana de {d.confirmacao.qtd} · média {duracaoLegivel(d.confirmacao.media_h)}</> : "Nenhum prazo confirmado"}{d.aConfirmar ? <> · {d.aConfirmar} a confirmar</> : null}</>} />
        <Kpi titulo="Cumpridos com folga" icone={<CheckCircle2 size={15} />} valor={encerrados ? <NumeroQueConta valor={pctFolga} sufixo="%" /> : "—"} tom={encerrados && pctFolga >= 80 ? "bom" : "normal"}
          detalhe={encerrados ? <>{d.prazos.folga} de {encerrados} prazos cumpridos ou vencidos</> : "Nenhum prazo cumprido ou vencido"} />
        <Kpi titulo="Vencidos sem baixa" icone={<AlarmClock size={15} />} valor={d.prazos.vencido} tom={d.prazos.vencido ? "alerta" : "normal"}
          {...(d.prazos.vencido ? { href: vencidosHref, rotuloHref: "ver o que precisa de atenção no Hoje" } : {})}
          detalhe={d.prazos.nao_confirmado ? <>e {d.prazos.nao_confirmado} venceram sem confirmar</> : "Confirmados com data passada e sem baixa"} />
        <Kpi titulo="Caixa para ler" icone={<Inbox size={15} />} className="col-span-2 lg:col-span-1" href="/app/publicacoes" rotuloHref="abrir a caixa de publicações" valor={<NumeroQueConta valor={d.caixa.total} />} tom={d.caixa.mais7 ? "alerta" : "normal"}
          detalhe={idadeMaisAntiga != null ? <>A mais antiga chegou há {idadeMaisAntiga === 0 ? "menos de 1 dia" : `${idadeMaisAntiga} dia${idadeMaisAntiga === 1 ? "" : "s"}`}</> : "Nada esperando leitura"} />
      </dl>

      <div className="app-escada grid grid-cols-1 gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <section aria-labelledby="ind-prazos" className="card p-4 sm:p-5">
          <SectionHeader id="ind-prazos" title="Prazos do período" voice="Prazos com data fatal no período, pela data da baixa." />
          <BarraPrazos faixas={d.prazos} rotulo="Prazos do período por faixa de cumprimento" />
          {(d.prazos.vencido > 0 || d.prazos.nao_confirmado > 0) && (
            <p className="mt-3 text-small max-sm:mt-1.5"><Link href="/app/agenda" className={LINK_TEXTO}>Ver os prazos na agenda</Link></p>
          )}
        </section>

        <section aria-labelledby="ind-caixa" className="card p-4 sm:p-5">
          <SectionHeader id="ind-caixa" title="Caixa para ler, por idade" count={d.caixa.total}
            voice="Publicações ainda sem triagem, de qualquer data." />
          <BarrasIdade caixa={d.caixa} />
          {d.caixa.total > 0 && <p className="mt-3 text-small max-sm:mt-1.5"><Link href="/app/publicacoes" className={LINK_TEXTO}>Abrir a caixa de publicações</Link></p>}
        </section>
      </div>

      {prazosFuturos}

      <section aria-labelledby="ind-serie" className="card mt-6 p-4 sm:p-5">
        <SectionHeader id="ind-serie" title="Chegadas e triagens por dia" count={d.chegaram} />
        <SerieDiaria serie={d.serie} />
      </section>

      {equipe && (
        <section aria-labelledby="ind-pessoas" className="mt-8">
          <SectionHeader id="ind-pessoas" title="Por pessoa" count={pessoas.length}
            voice="Tempo mediano até a triagem e até a confirmação, e como cada responsável cumpriu os prazos." />
          {pessoas.length ? (
            <>
            <ul className="space-y-2.5 md:hidden">
              {pessoas.map((l) => (
                <CartaoLinha key={l.user_id ?? "sem"} titulo={nome(l.user_id)} hrefTitulo={hrefPessoa(l.user_id)} rotuloHref={rotuloPessoa(l.user_id)} itens={[
                  ...itensFaixa(l.faixas, faixasCartao.filter((f) => ehRisco(f.key))),
                  { rotulo: "Triadas", valor: l.triagem.qtd },
                  { rotulo: "Até a triagem", valor: tempoCelula(l.triagem) },
                  { rotulo: "Confirmados", valor: l.confirmacao.qtd },
                  { rotulo: "Até confirmar", valor: tempoCelula(l.confirmacao) },
                  ...itensFaixa(l.faixas, faixasCartao.filter((f) => !ehRisco(f.key))),
                ]} />
              ))}
            </ul>
            <div className="hidden md:block">
            <TabelaRolavel rotulo="Indicadores por pessoa">
              <table className="w-full min-w-[46rem] border-collapse">
                <caption className="sr-only">Indicadores por pessoa no período</caption>
                <thead className="border-b border-line bg-sunken">
                  <tr>
                    <th scope="col" className={TH}>Pessoa</th>
                    <th scope="col" className={THN}>Triadas</th>
                    <th scope="col" className={THN}>Até a triagem</th>
                    <th scope="col" className={THN}>Confirmados</th>
                    <th scope="col" className={THN}>Até confirmar</th>
                    {faixasTabela.map((f) => <th key={f.key} scope="col" className={THN}>{f.curta}</th>)}
                  </tr>
                </thead>
                <tbody className="app-escada divide-y divide-line">
                  {pessoas.map((l) => (
                    <tr key={l.user_id ?? "sem"}>
                      <th scope="row" className={`${TD} text-left font-medium`}>
                        {hrefPessoa(l.user_id)
                          ? <Link href={hrefPessoa(l.user_id)!} aria-label={rotuloPessoa(l.user_id)} title="Ver só os números desta pessoa" className={LINK_PESSOA}>{nome(l.user_id)}</Link>
                          : nome(l.user_id)}
                      </th>
                      <td className={TDN}>{l.triagem.qtd}</td>
                      <td className={TDN}>{tempoCelula(l.triagem)}</td>
                      <td className={TDN}>{l.confirmacao.qtd}</td>
                      <td className={TDN}>{tempoCelula(l.confirmacao)}</td>
                      {faixasTabela.map((f) => (
                        <td key={f.key} className={`${TDN} ${(f.key === "vencido" || f.key === "nao_confirmado") && l.faixas[f.key] ? "font-semibold text-danger" : ""}`}>{l.faixas[f.key]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TabelaRolavel>
            </div>
            </>
          ) : <p className="text-small text-muted">Sem movimento por pessoa no período.</p>}
        </section>
      )}

      <section aria-labelledby="ind-tribunais" className="mt-8">
        <SectionHeader id="ind-tribunais" title="Por tribunal" count={tribunais.length} />
        {tribunais.length ? (
          <>
          <ul className="space-y-2.5 md:hidden">
            {tribunais.map((l) => (
              <CartaoLinha key={l.tribunal || "sem"} mono titulo={rotuloTribunal(l.tribunal)}
                rodape={l.pendentes > 0 && l.tribunal ? <Link href={caixaDoTribunal(l.tribunal)} className="btn-link inline-flex min-h-10 items-center">Abrir a caixa do {l.tribunal}</Link> : undefined}
                itens={[
                  ...itensFaixa(l.faixas, faixasCartao.filter((f) => ehRisco(f.key))),
                  { rotulo: "Para ler", valor: l.pendentes, classe: l.pendentes ? "font-semibold text-warn-700" : "" },
                  { rotulo: "Chegaram", valor: l.chegaram },
                  { rotulo: "Até a triagem", valor: tempoCelula(l.triagem) },
                  { rotulo: "Até confirmar", valor: tempoCelula(l.confirmacao) },
                  ...itensFaixa(l.faixas, faixasCartao.filter((f) => !ehRisco(f.key))),
                ]} />
            ))}
          </ul>
          <div className="hidden md:block">
          <TabelaRolavel rotulo="Indicadores por tribunal">
            <table className="w-full min-w-[46rem] border-collapse">
              <caption className="sr-only">Indicadores por tribunal no período</caption>
              <thead className="border-b border-line bg-sunken">
                <tr>
                  <th scope="col" className={TH}>Tribunal</th>
                  <th scope="col" className={THN}>Chegaram</th>
                  <th scope="col" className={THN}>Para ler</th>
                  <th scope="col" className={THN}>Até a triagem</th>
                  <th scope="col" className={THN}>Até confirmar</th>
                  {faixasTabela.map((f) => <th key={f.key} scope="col" className={THN}>{f.curta}</th>)}
                </tr>
              </thead>
              <tbody className="app-escada divide-y divide-line">
                {tribunais.map((l) => (
                  <tr key={l.tribunal || "sem"}>
                    <th scope="row" className={`${TD} text-left font-mono font-medium`}>{rotuloTribunal(l.tribunal)}</th>
                    <td className={TDN}>{l.chegaram}</td>
                    <td className={TDN}>
                      {l.pendentes > 0 && l.tribunal
                        ? <Link href={caixaDoTribunal(l.tribunal)} className={LINK_NUMERO} title={`Abrir a caixa do ${l.tribunal}`}>{l.pendentes}<span className="sr-only">: abrir a caixa do {l.tribunal}</span></Link>
                        : l.pendentes}
                    </td>
                    <td className={TDN}>{tempoCelula(l.triagem)}</td>
                    <td className={TDN}>{tempoCelula(l.confirmacao)}</td>
                    {faixasTabela.map((f) => (
                      <td key={f.key} className={`${TDN} ${(f.key === "vencido" || f.key === "nao_confirmado") && l.faixas[f.key] ? "font-semibold text-danger" : ""}`}>{l.faixas[f.key]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TabelaRolavel>
          </div>
          </>
        ) : <p className="text-small text-muted">Sem publicações ou prazos no período.</p>}
      </section>

      <section aria-labelledby="ind-oabs" className="mt-8">
        <SectionHeader id="ind-oabs" title="Publicações por OAB" count={d.porOab.length} />
        {d.porOab.length ? (
          <TabelaRolavel rotulo="Publicações por OAB">
            <table className="w-full min-w-[22rem] border-collapse">
              <caption className="sr-only">Publicações que chegaram por OAB no período</caption>
              <thead className="border-b border-line bg-sunken">
                <tr>
                  <th scope="col" className={TH}>OAB</th>
                  <th scope="col" className={THN}>Chegaram</th>
                  <th scope="col" className={THN}>Ainda para ler</th>
                </tr>
              </thead>
              <tbody className="app-escada divide-y divide-line">
                {d.porOab.map((o) => (
                  <tr key={o.oab_id ?? "sem"}>
                    <th scope="row" className={`${TD} text-left font-medium`}>{o.rotulo}</th>
                    <td className={TDN}>{o.chegaram}</td>
                    <td className={TDN}>
                      {o.pendentes > 0
                        ? <Link href={`/app/publicacoes?oab=${o.oab_id ?? SEM_OAB}`} title={`Abrir a caixa de ${o.rotulo}`}
                            className={`${LINK_NUMERO} max-md:inline-flex max-md:min-h-10 max-md:min-w-10 max-md:items-center max-md:justify-end`}>
                            {o.pendentes}<span className="sr-only">: abrir a caixa de {o.rotulo}</span>
                          </Link>
                        : o.pendentes}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabelaRolavel>
        ) : <p className="text-small text-muted">{equipe ? "Nenhuma publicação chegou no período." : outro ? `Nenhuma publicação das OABs que ${outro.nome} acompanha chegou no período.` : "Nenhuma publicação das OABs que você acompanha chegou no período."}</p>}
      </section>

      {comoCalculamos}
    </div>
  );
}
