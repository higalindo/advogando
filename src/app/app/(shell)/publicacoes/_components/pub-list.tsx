import Link from "@/components/link";
import { CaixaEntrada } from "@/components/illustrations";
import { Urgencia, dm, feriadosDoTribunal, situacaoPrazo, type Situacao } from "@/components/app/bits";
import { diasUteisAte } from "@/lib/prazos";
import { plural } from "@/lib/text";
import { textoAvisoTriagem } from "@/lib/djen-triagem";
import { CATEGORIAS } from "../_lib/categorias";
import { ABAS_PRINCIPAIS, ABAS_MAIS, ROTULO_ABA, PAGINA, ORDENS, ordemEfetiva, ordemPadrao, qsDe, temFiltro, type Filtros, type Lista, type PubItem, type Aba } from "../_lib/lista";
import type { PubStatus } from "@/app/app/_actions/publicacoes";
import { PubSearch } from "./pub-search";
import { PubFilters, PubOrdem } from "./pub-filters";
import { LidaRapida } from "./status-button";
import { CartaoMenu } from "./cartao-menu";
import { SelecaoProvider, SelecaoCheckbox } from "./pub-selecao";

const TOM: Record<Situacao["tom"], string> = { danger: "text-danger font-semibold", warn: "text-warn font-semibold", ok: "text-brand-700", muted: "text-muted" };

type Grupo = { chave: string; titulo: string; itens: PubItem[] };

/** Estado vazio de cada situação (sem filtros). */
const VAZIO: Partial<Record<Aba, { titulo: string; texto: string }>> = {
  ciencia: { titulo: "Nada só para ciência", texto: "Aqui ficam as listas de distribuição, editais e outros avisos sem prazo nem providência." },
  confirmadas: { titulo: "Nenhum prazo confirmado ainda", texto: "Ao confirmar o prazo de uma publicação, ela vem para cá e o prazo vai para a Agenda e o Board." },
  arquivadas: { titulo: "Nada arquivado", texto: "Aqui ficam as publicações marcadas como “Lida, sem providência”." },
  descartadas: { titulo: "Nenhuma publicação descartada", texto: "Descartadas saem da caixa com o motivo registrado. Dá para devolvê-las à caixa a qualquer momento." },
  todas: { titulo: "Caixa vazia", texto: "Nenhuma publicação aberta. As novas chegam sozinhas do DJEN todos os dias." },
  lidas: { titulo: "Nenhuma publicação lida na caixa", texto: "As que você marcar como lidas, sem arquivar, ficam aqui. Na primeira busca, as que já chegaram com o prazo vencido também vêm direto para cá." },
  decidir: { titulo: "Nada para ler e decidir", texto: "Decisões, sentenças e outros atos sem prazo claro aparecem aqui quando chegam." },
};

/** "A confirmar" agrupada por urgência (dias úteis até a data fatal). */
function agrupar(itens: PubItem[], hoje: string, feriadosDe: (t: string | null) => Set<string>): Grupo[] {
  const g: Record<string, Grupo> = {
    vencido: { chave: "vencido", titulo: "Vencidos", itens: [] },
    ja: { chave: "ja", titulo: "Hoje e no próximo dia útil", itens: [] },
    semana: { chave: "semana", titulo: "Nos próximos 5 dias úteis", itens: [] },
    depois: { chave: "depois", titulo: "Depois", itens: [] },
    sem: { chave: "sem", titulo: "Sem data", itens: [] },
  };
  for (const i of itens) {
    const fim = i.prazo?.fim?.slice(0, 10);
    if (!fim) { g.sem.itens.push(i); continue; }
    if (fim < hoje) { g.vencido.itens.push(i); continue; }
    const n = diasUteisAte(hoje, fim, feriadosDe(i.tribunal));
    (n <= 1 ? g.ja : n <= 5 ? g.semana : g.depois).itens.push(i);
  }
  return Object.values(g).filter((x) => x.itens.length);
}

/** `botoes`: quantos botões ficam no canto direito do cartão (reserva espaço para o título não passar por baixo). */
function Cartao({ i, href, selecionado, soXl, compacto, hoje, feriados, botoes }: { i: PubItem; href: string; selecionado: boolean; soXl: boolean; compacto: boolean; hoje: string; feriados: Set<string>; botoes: number }) {
  // Não lida é marca à parte (read_at): vale também em "Sem providência" e "Descartadas"
  const nova = i.naoLida;
  const sit = i.prazo?.fim && i.prazo.status !== "cumprido" ? situacaoPrazo(i.prazo.fim, hoje, feriados, i.prazo.meta) : null;
  const cat = i.categoria ? CATEGORIAS[i.categoria] : null;
  return (
    <Link href={href} data-pub-id={i.id} aria-current={selecionado && !soXl ? "page" : undefined}
      className={`flex gap-3 border-l-4 p-3 ${botoes >= 2 ? "pr-20 sm:pr-20 pointer-coarse:pr-24 sm:pointer-coarse:pr-24" : botoes === 1 ? "pr-11 sm:pr-11 pointer-coarse:pr-12 sm:pointer-coarse:pr-12" : ""} outline-none transition-colors hover:bg-sunken focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${compacto ? "" : "sm:px-4 sm:py-3.5"} group-has-[>label]:!border-l-transparent group-has-[>label]:!bg-transparent ${!selecionado ? "border-l-transparent" : soXl ? "border-l-transparent xl:border-l-brand xl:bg-brand-50" : "border-l-brand bg-brand-50"}`}>
      <div className="w-[3.75rem] shrink-0 text-center">
        <p className={`font-mono text-[0.9375rem] leading-6 tabular-nums slashed-zero ${nova ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{dm(i.externa?.data ?? i.data)}</p>
        <p className="text-[11px] leading-tight tracking-normal text-muted uppercase">{i.externa ? (i.externa.modo === "ciencia" ? "ciência" : "diário") : "disponib."}</p>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {nova && <span className="size-2 rounded-full bg-brand" role="img" aria-label="Não lida" title="Não lida" />}
          <Urgencia v={i.urgencia} />
          {cat && <span className={`badge ${cat.cls}`}>{cat.label}</span>}
          {!i.ativo && <span className="badge border-danger/30 bg-danger-50 text-danger">Cancelada no DJEN</span>}
          {i.status === "descartada" && <span className="badge border-line bg-sunken text-muted">Descartada</span>}
          {i.status === "arquivada" && <span className="badge border-line bg-sunken text-muted">Sem providência</span>}
          {i.edital && <span className="badge border-info/30 bg-info-50 text-info">Edital</span>}
          {i.externa && <span className="badge border-tag-violet-line bg-tag-violet text-tag-violet-ink">{i.externa.rotulo}</span>}
          {!i.processId && i.numero && <span className="badge border-warn/40 text-warn">Processo não cadastrado</span>}
          {i.anteriorMonitoramento && <span className="badge border-line text-muted" title="Disponibilizada antes de a OAB entrar no monitoramento">Anterior ao monitoramento</span>}
        </div>
        <p className={`mt-1.5 leading-snug ${nova ? "font-semibold text-ink" : "font-medium text-ink-2"} ${!i.ativo ? "line-through decoration-1" : ""} ${compacto ? "line-clamp-2 text-sm" : "text-[0.9375rem]"}`}>{i.titulo}</p>
        {i.partes && <p className="mt-0.5 line-clamp-1 text-small text-ink-2">{i.partes}</p>}
        <p className="mt-1 truncate text-data text-muted" title={`${i.tribunal ?? "—"}${i.numero ? ` · ${i.numero}` : ""}`}>{i.tribunal ?? "—"}{i.numero ? ` · ${i.numero}` : ""}</p>
        {!compacto && (
          <p className="mt-1.5 line-clamp-2 text-small text-ink-2 xl:hidden">
            {i.aiStatus === "done" ? i.resumo : i.aiStatus === "skipped" ? i.orgao : i.aiStatus === "error" ? "Resumo indisponível. Leia o texto integral." : "Resumo em preparação…"}
          </p>
        )}
        {i.vencidoNaEntrada && (
          <p className="mt-1.5 text-caption text-muted" data-triagem="prazo-vencido">{textoAvisoTriagem({ data_fim: i.vencidoNaEntrada })}</p>
        )}
        {i.prazo && (
          <p className="mt-1.5 text-caption">
            <span className={i.prazo.status === "sugerido" ? "font-semibold text-warn" : "font-semibold text-brand-700"}>
              {i.prazo.status === "sugerido" ? "Prazo a confirmar" : i.prazo.status === "confirmado" ? "Prazo confirmado" : "Prazo cumprido"}
            </span>
            {i.prazo.fim && <span className="font-mono tabular-nums text-ink-2"> · {dm(i.prazo.fim)}</span>}
            {i.prazo.fim && i.prazo.recesso && i.prazo.status !== "cumprido" && <span className="text-ink-2">, depois do recesso</span>}
            {sit && <span className={TOM[sit.tom]}> · {sit.texto}</span>}
          </p>
        )}
        {i.audiencia && (
          <p className="mt-1.5 text-caption" data-audiencia={i.audiencia.status}>
            <span className={i.audiencia.status === "sugerida" ? "font-semibold text-warn" : "font-semibold text-brand-700"}>
              {i.audiencia.status === "sugerida" ? "Audiência a confirmar" : "Audiência na agenda"}
            </span>
            <span className="font-mono tabular-nums text-ink-2"> · {dm(i.audiencia.data)}{i.audiencia.hora ? `, ${i.audiencia.hora}` : ""}</span>
          </p>
        )}
      </div>
    </Link>
  );
}

/**
 * Caixa de publicações: abas com contadores, busca instantânea, filtros, cartões e paginação.
 * `compacto`: coluna da esquerda do mestre-detalhe.
 */
export function PubList({ lista, filtros: filtrosUrl, hoje, selecionado, selecionadoSoXl = false, compacto = false, podeTriar = false, eu = "", atalhos = true }: {
  lista: Lista; filtros: Filtros; hoje: string; selecionado: string | null; selecionadoSoXl?: boolean; compacto?: boolean;
  /** "pub.triar": menu "…" nos cartões, marcar como lida e ações em lote. */
  podeTriar?: boolean; eu?: string;
  /** Preferência "Atalhos de uma letra"; desligada, a linha de atalhos some. */
  atalhos?: boolean;
}) {
  const { itens, total, contagens } = lista;
  // Página efetiva: ?p além do fim já vem limitada à última por carregarLista (nada de "Página 1000 de 2").
  const filtros: Filtros = { ...filtrosUrl, p: lista.pagina };
  const qs = qsDe(filtros);
  const params = Object.fromEntries(new URLSearchParams(qs));
  const href = (id: string) => `/app/publicacoes/${id}${qs ? `?${qs}` : ""}`;
  const abaHref = (f: Aba) => { const s = qsDe({ ...filtros, f, p: 1 }); return `/app/publicacoes${s ? `?${s}` : ""}`; };
  const cache = new Map<string, Set<string>>();
  const feriadosDe = (t: string | null) => {
    const k = t ?? "";
    if (!cache.has(k)) cache.set(k, feriadosDoTribunal(lista.feriadosRows, t));
    return cache.get(k)!;
  };
  const filtrando = temFiltro(filtros);
  const abasVisiveis = ABAS_PRINCIPAIS.filter(([k]) => !filtrando || !contagens || k === filtros.f || k === "todas" || (contagens[k] ?? 0) > 0);
  const ativos = [filtros.trib, filtros.cat, filtros.oab, filtros.org].filter(Boolean).length;
  const abaMais = ABAS_MAIS.some(([k]) => k === filtros.f);
  const n = contagens?.[filtros.f];
  const ordem = ordemEfetiva(filtros);
  const grupos = filtros.f === "prazo" && ordem === "fatal" ? agrupar(itens, hoje, feriadosDe) : null;

  const lista1 = (xs: PubItem[]) => (
    <ul className="divide-y divide-line">
      {xs.map((i) => {
        const rapida = podeTriar && i.status === "nova" && i.ativo;
        const botoes = (rapida ? 1 : 0) + (podeTriar ? 1 : 0);
        return (
          <li key={i.id} className={`group relative flex ${selecionado === i.id ? `has-[>label]:bg-brand-50 has-[>label]:shadow-[inset_4px_0_0_var(--color-brand)] ${selecionadoSoXl ? "max-xl:has-[>label]:bg-transparent max-xl:has-[>label]:shadow-none" : ""}` : ""}`}>
            <SelecaoCheckbox id={i.id} titulo={i.titulo} />
            <div className="min-w-0 flex-1">
              <Cartao i={i} href={href(i.id)} selecionado={selecionado === i.id} soXl={selecionadoSoXl} compacto={compacto} hoje={hoje} feriados={feriadosDe(i.tribunal)} botoes={botoes} />
            </div>
            {botoes > 0 && (
              <div className="absolute right-2 top-2 flex gap-1 pointer-coarse:gap-2">
                {rapida && <LidaRapida id={i.id} titulo={i.titulo} />}
                {podeTriar && <CartaoMenu id={i.id} titulo={i.titulo} status={(["nova", "lida", "arquivada", "descartada"].includes(i.status) ? i.status : "nova") as PubStatus} ativo={i.ativo}
                  naoLida={i.naoLida} processo={i.processId ? { id: i.processId, nome: i.numero ?? "Processo" } : null} membros={lista.membros} eu={eu} />}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );

  const limparHref = (() => { const s = qsDe({ f: filtros.f, q: "", trib: "", cat: "", oab: "", org: "", ordem: filtros.ordem, p: 1 }); return `/app/publicacoes${s ? `?${s}` : ""}`; })();

  return (
    <div className="space-y-3">
      <nav aria-label="Situação das publicações" data-abas="pilula" className="flex w-full max-w-full flex-wrap gap-0.5 rounded-[1.25rem] border border-line bg-sunken p-1">
        {abasVisiveis.map(([k, l]) => {
          const c = contagens?.[k];
          const atual = filtros.f === k;
          return (
            <Link key={k} href={abaHref(k)} aria-current={atual ? "page" : undefined} scroll={false}
              aria-label={c != null ? `${l}: ${plural(c, "publicação", "publicações")}` : l}
              className={`transition-quick inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-ui outline-none focus-visible:ring-2 focus-visible:ring-brand ${atual ? "bg-sheet text-ink shadow-raised" : "text-ink-2 hover:bg-sheet/60 hover:text-ink"}`}>
              {l}
              {c != null && <span className={`rounded-full px-1.5 font-mono text-[11px] font-semibold tabular-nums ${k === "prazo" && c > 0 ? "bg-deadline-soon-bg text-deadline-soon" : atual ? "bg-sunken text-ink-2" : "text-muted"}`}>{c > 999 ? "999+" : c}</span>}
            </Link>
          );
        })}
        {abaMais && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-sheet px-3 py-1.5 text-ui text-ink shadow-raised" aria-current="page">
            {ROTULO_ABA[filtros.f]}{n != null && <span className="rounded-full bg-sunken px-1.5 font-mono text-[11px] font-semibold tabular-nums text-ink-2">{n}</span>}
          </span>
        )}
      </nav>
      <p className="sr-only" role="status">{ROTULO_ABA[filtros.f]}: {plural(n ?? total, "publicação", "publicações")}{filtrando ? " com os filtros atuais" : ""}.</p>

      {/* Sempre com quebra: os filtros abertos ocupam a linha inteira abaixo da busca */}
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1"><PubSearch inicial={filtros.q} params={params} /></div>
        <PubFilters params={params} tribunais={lista.tribunais} oabs={lista.oabs} orgaos={lista.orgaos} mais={ABAS_MAIS} ativos={ativos} contagens={contagens} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PubOrdem params={params} atual={ordem} padrao={ordemPadrao(filtros.f)} opcoes={ORDENS} />
        {lista.soComPrazo && <p className="text-caption text-muted">Pela data fatal: só as publicações com prazo em aberto.</p>}
      </div>

      {lista.erro && (
        <p role="alert" className="card border-danger/30 bg-danger-50 p-4 text-small text-danger">Não conseguimos carregar as publicações agora. Atualize a página em instantes.</p>
      )}

      {abaMais && (
        <p className="text-small text-ink-2" aria-hidden>{ROTULO_ABA[filtros.f]}: {plural(n ?? total, "publicação", "publicações")}{filtrando ? " com os filtros atuais" : ""}.</p>
      )}

      {itens.length ? (
        <SelecaoProvider ids={itens.map((i) => i.id)} podeTriar={podeTriar}>
        <div className="card overflow-hidden">
          {abaMais && !grupos && (
            <h3 className="flex items-center gap-2 border-b border-line bg-sunken px-4 py-2.5 text-overline text-ink-2">
              {ROTULO_ABA[filtros.f]}<span className="rounded-full bg-sheet px-1.5 font-mono text-[11px] font-semibold tabular-nums tracking-normal text-ink-2">{n ?? total}</span>
            </h3>
          )}
          {grupos ? grupos.map((g) => (
            <section key={g.chave} aria-labelledby={`grp-${g.chave}`}>
              <h3 id={`grp-${g.chave}`} className={`border-b px-4 py-2.5 text-overline ${g.chave === "vencido" || g.chave === "ja" ? "border-deadline-critical-line bg-deadline-critical-bg text-danger-700" : g.chave === "semana" ? "border-deadline-soon-line bg-deadline-soon-bg text-deadline-soon" : "border-line bg-sunken text-ink-2"}`}>
                {g.titulo}<span className="font-mono font-medium tracking-normal opacity-80"> · <span className="tabular-nums">{g.itens.length}</span></span>
              </h3>
              {lista1(g.itens)}
            </section>
          )) : lista1(itens)}
        </div>
        </SelecaoProvider>
      ) : !lista.erro && (
        <div className="card px-6 py-10 text-center text-body">
          <CaixaEntrada size={120} className="mx-auto text-ink-2" />
          {filtros.p > 1 ? (
            <>
              <p className="mt-4 text-title-3 text-ink">Esta página não existe.</p>
              <p className="mt-1 text-muted">{total > 0 ? `A lista tem ${Math.ceil(total / PAGINA)} página${Math.ceil(total / PAGINA) === 1 ? "" : "s"}.` : "A lista está vazia."}</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {total > 0 && <Link href={`/app/publicacoes?${qsDe(filtros, { p: Math.ceil(total / PAGINA) })}`} className="btn-primary">Ir para a última página</Link>}
                <Link href={`/app/publicacoes${qsDe(filtros, { p: 1 }) ? `?${qsDe(filtros, { p: 1 })}` : ""}`} className="btn-ghost">Ir para a primeira</Link>
              </div>
            </>
          ) : filtrando ? (
            <>
              <p className="mt-4 text-title-3 text-ink">Nada encontrado com esses filtros.</p>
              <p className="mx-auto mt-1 max-w-[46ch] text-muted">
                {filtros.f !== "todas" && !lista.soComPrazo && (contagens?.todas ?? 0) > 0
                  ? `Há ${plural(contagens!.todas!, "publicação", "publicações")} com esses filtros em outras abas.`
                  : "Tente outro nome, outro número ou limpe os filtros."}
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Link href={limparHref} className="btn-ghost">Limpar filtros</Link>
                {filtros.f !== "todas" && <Link href={abaHref("todas")} className="btn-ghost">Ver todas</Link>}
              </div>
            </>
          ) : lista.soComPrazo ? (
            <>
              <p className="mt-4 text-title-3 text-ink">Nenhuma publicação com prazo em aberto nesta lista.</p>
              <p className="mx-auto mt-1 max-w-[46ch] text-muted">A ordem pela data fatal mostra só as que têm prazo. Volte para “Mais recentes” para ver todas.</p>
              <div className="mt-3"><Link href={`/app/publicacoes${qsDe(filtros, { ordem: "", p: 1 }) ? `?${qsDe(filtros, { ordem: "", p: 1 })}` : ""}`} className="btn-ghost">Ver pelas mais recentes</Link></div>
            </>
          ) : filtros.f === "novas" ? (
            <>
              <p className="mt-4 text-title-3 text-ink">Nenhuma publicação para ler. Bom trabalho.</p>
              <p className="mt-1 text-muted">As novas chegam sozinhas do DJEN todos os dias.</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {(contagens?.prazo ?? 0) > 0 && <Link href={abaHref("prazo")} className="btn-primary">Ver prazos a confirmar</Link>}
                <Link href={abaHref("todas")} className="btn-ghost">Ver todas</Link>
              </div>
            </>
          ) : filtros.f === "prazo" ? (
            <>
              <p className="mt-4 text-title-3 text-ink">Nenhum prazo a confirmar.</p>
              <p className="mx-auto mt-1 max-w-[46ch] text-muted">Quando uma publicação trouxer prazo, ele aparece aqui para você conferir a contagem e confirmar.</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Link href={abaHref("novas")} className="btn-ghost">Ver publicações para ler</Link>
                <Link href={abaHref("todas")} className="btn-ghost">Ver todas</Link>
              </div>
            </>
          ) : VAZIO[filtros.f] ? (
            <>
              <p className="mt-4 text-title-3 text-ink">{VAZIO[filtros.f]!.titulo}</p>
              <p className="mx-auto mt-1 max-w-[46ch] text-muted">{VAZIO[filtros.f]!.texto}</p>
              <div className="mt-3"><Link href={abaHref("todas")} className="btn-ghost">Ver todas</Link></div>
            </>
          ) : (
            <>
              <p className="mt-4 text-title-3 text-ink">Nada por aqui.</p>
              <div className="mt-3"><Link href={abaHref("todas")} className="btn-ghost">Ver todas</Link></div>
            </>
          )}
        </div>
      )}

      {total > PAGINA && (
        <nav className="flex items-center justify-between text-small" aria-label="Paginação">
          <span className="tabular-nums text-muted">Página {filtros.p} de {Math.ceil(total / PAGINA)} · {plural(total, "item", "itens")}</span>
          <div className="flex gap-2">
            {filtros.p > 1 && <Link className="btn-ghost py-1.5" href={`/app/publicacoes?${qsDe(filtros, { p: filtros.p - 1 })}`} scroll={false}>Anteriores</Link>}
            {filtros.p * PAGINA < total && <Link className="btn-ghost py-1.5" href={`/app/publicacoes?${qsDe(filtros, { p: filtros.p + 1 })}`} scroll={false}>Próximas</Link>}
          </div>
        </nav>
      )}

      {atalhos && <p className="hidden text-caption text-muted md:block">
        Atalhos: <kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">J</kbd>/<kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">K</kbd> ou setas, próxima e anterior · <kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">A</kbd> lida, sem providência · <kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">L</kbd> lida e seguir · <kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">U</kbd> não lida · <kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">C</kbd> ir para o prazo · <kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">/</kbd> buscar · <kbd className="mono rounded-sm border border-line bg-sheet px-1 shadow-sheet">?</kbd> todos
      </p>}
    </div>
  );
}
