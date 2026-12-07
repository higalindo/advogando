import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireOffice } from "@/lib/auth";
import { hojeBR } from "@/lib/sync";
import { carregarLista, lerFiltros, qsDe } from "../_lib/lista";
import { PubList } from "../_components/pub-list";
import { PubDetalhe } from "../_components/pub-detail";
import { PubHotkeys } from "../_components/pub-hotkeys";
import { SemAcesso } from "../_components/sem-acesso";
import { ProcessoGaveta, processoDoAbrir } from "../_components/processo-gaveta";
import { can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Publicação" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Publicação aberta. Em telas largas, a lista (com os mesmos filtros da URL) fica à esquerda
 * e j/k passam de uma para outra (itens 39 e 111).
 */
export default async function PublicacaoDetalhe({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!UUID_RE.test(id)) notFound();
  const filtros = lerFiltros(sp);
  const ctx = await requireOffice();
  if (!(await can(ctx, "pub.ver"))) return <SemAcesso titulo="Sem acesso às publicações" texto="Sua função não permite ver publicações. Peça acesso a um(a) sócio(a)." />;
  // Publicação que não existe mais (ou de outro escritório): links antigos, como os do sino de avisos,
  // voltam para a caixa com o aviso de que o item foi removido, em vez de cair numa página 404.
  const { data: existe } = await ctx.supabase.from("publications").select("id").eq("id", id).eq("office_id", ctx.office.id).maybeSingle();
  if (!existe) redirect("/app/publicacoes?removida=1");
  const [lista, podeTriar] = await Promise.all([carregarLista(ctx, filtros), can(ctx, "pub.triar")]);
  const qs = qsDe({ ...filtros, p: lista.pagina });
  const ids = lista.itens.map((i) => i.id);
  // Escritório › Preferências › "Atalhos de uma letra" (mesma leitura do layout): desligado = j/k/a/u/c e / não agem
  const atalhos = (ctx.profile?.prefs && typeof ctx.profile.prefs === "object" ? (ctx.profile.prefs as { atalhos?: boolean }).atalhos : undefined) !== false;
  const idx = ids.indexOf(id);
  const proximoId = idx >= 0 ? ids[idx + 1] ?? null : null;
  // Anterior/próxima no celular e no tablet, onde a lista ao lado não aparece
  const anteriorId = idx > 0 ? ids[idx - 1] : null;

  return (
    <>
      <div className="xl:grid xl:grid-cols-[minmax(320px,380px)_minmax(0,1fr)] xl:items-start xl:gap-6">
        <div className="hidden xl:sticky xl:top-20 xl:block xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:pr-1" aria-label="Lista de publicações" role="region">
          <PubList lista={lista} filtros={filtros} hoje={hojeBR()} selecionado={id} compacto podeTriar={podeTriar} eu={ctx.user.id} atalhos={atalhos} />
        </div>
        <div className="min-w-0">
          <PubDetalhe ctx={ctx} id={id} qs={qs} proximoId={proximoId} anteriorId={anteriorId} posicao={idx >= 0 ? idx + 1 : null} total={ids.length} />
        </div>
      </div>
      <PubHotkeys ids={ids} atual={id} detalhe qs={qs} letras={atalhos} />
      {/* ?abrir=processo-<id>: gaveta do processo ("Ver processo") */}
      {processoDoAbrir(sp.abrir) && <ProcessoGaveta ctx={ctx} id={processoDoAbrir(sp.abrir)!} closeHref={`/app/publicacoes/${id}${qs ? `?${qs}` : ""}`} />}
    </>
  );
}
