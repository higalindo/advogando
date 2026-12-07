import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "@/components/link";
import { TriangleAlert, UserSearch } from "lucide-react";
import { DocumentoSelo } from "@/components/illustrations";
import { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { PageHeader } from "@/components/app/bits";
import { AtalhosBotao } from "@/components/app/atalhos-botao";
import { carregarLista, lerFiltros, qsDe } from "./_lib/lista";
import { PubList } from "./_components/pub-list";
import { PubDetalhe } from "./_components/pub-detail";
import { PubHotkeys } from "./_components/pub-hotkeys";
import { SemAcesso } from "./_components/sem-acesso";
import { ColarIntimacaoBotao } from "./_components/colar-intimacao";
import { ProcessoGaveta, processoDoAbrir } from "./_components/processo-gaveta";
import { can } from "@/lib/permissions";
import { tribunaisDoEscritorio, tribunaisSemPublicar, avisoSemPublicar, type TribunalSemPublicar } from "@/lib/djen-monitor";

export const metadata: Metadata = { title: "Publicações" };

/** Celular: o detalhe ao lado da lista só aparece em telas largas, então nem buscamos os dados dele. */
async function ehCelular() {
  const h = await headers();
  if (h.get("sec-ch-ua-mobile") === "?1") return true;
  return /Mobi|Android|iPhone|iPod/i.test(h.get("user-agent") ?? "");
}

/**
 * Caixa de publicações. Em telas largas vira mestre-detalhe: a lista à esquerda e a primeira
 * publicação aberta à direita (item 111), Em telas menores, só a lista.
 * Sem <Suspense> de propósito: no build de produção, a resposta em duas partes travava a troca de aba e filtro
 * (a URL não mudava). Pelo mesmo motivo as telas do app não têm loading.tsx; a barra do topo (NavProgress) mostra o carregamento.
 */
export default async function Publicacoes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const filtros = lerFiltros(sp);
  const ctx = await requireOffice();
  if (!(await can(ctx, "pub.ver"))) return <SemAcesso titulo="Sem acesso às publicações" texto="Sua função não permite ver publicações. Peça acesso a um(a) sócio(a)." />;
  const [lista, celular, podeTriar, possiveis, semPublicar, podeColar] = await Promise.all([
    carregarLista(ctx, filtros), ehCelular(), can(ctx, "pub.triar"),
    // Possíveis publicações pendentes (tabela da migração 20261208000700_1; sem ela, 0)
    (async () => {
      const r = await ctx.supabase.from("possible_publications").select("id", { count: "exact", head: true })
        .eq("office_id", ctx.office.id).eq("status", "pendente");
      return r.error ? 0 : (r.count ?? 0);
    })().catch(() => 0),
    // "TJxx não publica desde dd/mm": tribunais do escritório parados no DJEN (nunca lança)
    tribunaisDoEscritorio(ctx.office.id).then((s) => tribunaisSemPublicar(s)).catch((): TribunalSemPublicar[] => []),
    // "Colar intimação" (item 2.1): quem lança prazo
    can(ctx, "prazo.lancar"),
  ]);
  // Escritório › Preferências › "Atalhos de uma letra" (mesma leitura do layout): desligado = j/k/a/u/c e / não agem
  const atalhos = (ctx.profile?.prefs && typeof ctx.profile.prefs === "object" ? (ctx.profile.prefs as { atalhos?: boolean }).atalhos : undefined) !== false;
  const qs = qsDe({ ...filtros, p: lista.pagina });
  const ids = lista.itens.map((i) => i.id);
  const primeiro = ids[0] ?? null;
  // ?abrir=processo-<id>: gaveta do processo sobre a caixa ("Ver processo" no detalhe)
  const abrirProc = processoDoAbrir(sp.abrir);

  return (
    <>
      <PageHeader overline="Caixa do DJEN" title="Publicações" sub="Comunicações do DJEN para as OABs do escritório, com resumo, categoria e prazo sugerido.">
        <Link href="/app/publicacoes/possiveis" className="btn-ghost py-2"><UserSearch size={16} aria-hidden />Possíveis publicações por nome
          {possiveis > 0 && <span className="badge border-warn/40 bg-warn-50 font-mono tabular-nums text-warn">{possiveis}<span className="sr-only"> a revisar</span></span>}
        </Link>
        {podeColar && <ColarIntimacaoBotao abrirAoCarregar={sp.colar === "1" || sp.colar === "extensao"} daExtensao={sp.colar === "extensao"} />}
        <AtalhosBotao />
      </PageHeader>
      {sp.colar === "extensao" && !podeColar && (
        <p role="status" className="card mb-6 flex items-start gap-3 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <TriangleAlert size={16} aria-hidden className="mt-px shrink-0 text-warn" />
          <span>A extensão trouxe uma intimação, mas a sua função não permite incluir intimações na caixa. Peça a um(a) sócio(a) para incluir ou para liberar o acesso.</span>
        </p>
      )}
      {sp.removida === "1" && (
        <p role="status" className="card mb-6 flex items-start gap-3 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <TriangleAlert size={16} aria-hidden className="mt-px shrink-0 text-warn" />
          <span>Esta publicação não está mais disponível. Ela pode ter sido removida ou o aviso era antigo.</span>
        </p>
      )}
      {semPublicar.length > 0 && (
        <p role="note" className="card mb-6 flex items-start gap-3 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <TriangleAlert size={16} aria-hidden className="mt-px shrink-0 text-warn" />
          <span><span className="font-semibold text-warn-700">{semPublicar.map(avisoSemPublicar).join(" · ")}.</span> Pode ser feriado local ou falha do tribunal; confira no site do tribunal se esperava algo.</span>
        </p>
      )}
      <div className="xl:grid xl:grid-cols-[minmax(340px,400px)_minmax(0,1fr)] xl:items-start xl:gap-6">
        <div className="xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:pr-1">
          <PubList lista={lista} filtros={filtros} hoje={hojeBR()} selecionado={celular ? null : primeiro} selecionadoSoXl podeTriar={podeTriar} eu={ctx.user.id} atalhos={atalhos} />
        </div>
        {!celular && (
          <div className="hidden min-w-0 xl:block">
            {primeiro ? (
              <PubDetalhe ctx={ctx} id={primeiro} qs={qs} proximoId={ids[1] ?? null} embutido />
            ) : (
              <div className="card px-6 py-14 text-center text-body text-muted">
                <DocumentoSelo size={148} className="mx-auto text-ink-2" />
                <p className="mt-4 text-title-3 text-ink">Nenhuma publicação nesta lista.</p>
                <p className="mt-1 font-voice text-[1.0625rem] leading-6">Quando houver uma, ela abre aqui, ao lado da lista.</p>
                <p className="mx-auto mt-2 max-w-[48ch]">Troque de aba ou limpe os filtros para ver outras.</p>
              </div>
            )}
          </div>
        )}
      </div>
      <PubHotkeys ids={ids} atual={celular ? null : primeiro} detalhe={false} qs={qs} letras={atalhos} />
      {abrirProc && <ProcessoGaveta ctx={ctx} id={abrirProc} closeHref={`/app/publicacoes${qs ? `?${qs}` : ""}`} />}
    </>
  );
}
