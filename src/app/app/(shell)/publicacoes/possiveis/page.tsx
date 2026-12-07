import type { Metadata } from "next";
import Link from "@/components/link";
import { AlertTriangle, ExternalLink, FileText, Scale } from "lucide-react";
import { Lupa } from "@/components/illustrations";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { certidaoUrl } from "@/lib/djen";
import { chaveOabDjen } from "@/lib/djen-regras";
import { allowsExtraOabs, planName, planOabLimit } from "@/lib/plans";
import { avisoSemPublicar, faltaMigracao, tribunaisDoEscritorio, tribunaisSemPublicar } from "@/lib/djen-monitor";
import { aceitarPossivel, descartarPossivel, reabrirPossivel } from "@/app/app/_actions/possiveis";
import { definirVigiarNome, vigiarNomeForm } from "@/app/app/_actions/vigiar-nome";
import { ActionButton, ActionForm } from "@/components/app/action";
import { Empty, PageHeader, Tabs, dmy } from "@/components/app/bits";
import { SemAcesso } from "../_components/sem-acesso";

export const metadata: Metadata = { title: "Possíveis publicações" };

type Aba = "pendente" | "aceita" | "descartada";
const ABAS: [Aba, string][] = [["pendente", "Para conferir"], ["aceita", "Aceitas"], ["descartada", "Descartadas"]];

type Linha = {
  id: string; origem: "advogado" | "cliente"; status: Aba; nome_buscado: string; client_id: string | null;
  hash: string; tribunal: string | null; orgao: string | null; tipo_comunicacao: string | null;
  numero_processo_mask: string | null; data_disponibilizacao: string | null; trecho: string | null;
  publication_id: string | null; created_at: string;
};

/**
 * Possíveis publicações: comunicações do DJEN que citam o nome exato de um advogado do escritório
 * (sem a OAB cadastrada) ou de um cliente vigiado. A equipe confere e aceita (vira publicação) ou descarta.
 * Sem <Suspense>/loading.tsx de propósito (ver src/components/app/nav-progress.tsx).
 */
export default async function PossiveisPublicacoes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const tabRaw = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const aba: Aba = ABAS.some(([k]) => k === tabRaw) ? (tabRaw as Aba) : "pendente";
  const ctx = await requireOffice();
  if (!(await can(ctx, "pub.ver"))) {
    return <SemAcesso titulo="Sem acesso às publicações" texto="Sua função não permite ver publicações. Peça acesso a um(a) sócio(a)." />;
  }
  const podeTriar = await can(ctx, "pub.triar");
  const [verClientes, editarClientes, verPlano, gerirOabs] = await Promise.all([
    can(ctx, "cliente.ver"), can(ctx, "cliente.editar"), can(ctx, "plano.ver"), can(ctx, "oab.gerenciar"),
  ]);

  const [{ data, error }, atrasados] = await Promise.all([
    ctx.supabase.from("possible_publications")
      .select("id, origem, status, nome_buscado, client_id, hash, tribunal, orgao, tipo_comunicacao, numero_processo_mask, data_disponibilizacao, trecho, publication_id, created_at")
      .eq("office_id", ctx.office.id).eq("status", aba)
      .order("data_disponibilizacao", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false })
      .limit(100),
    tribunaisDoEscritorio(ctx.office.id).then((t) => tribunaisSemPublicar(t)),
  ]);
  const semMigracao = !!error && faltaMigracao(error);

  // Clientes com o nome vigiado (mesmo que já tenham processo). Sem a coluna ainda: a seção some.
  type Cli = { id: string; name: string };
  let vigiados: Cli[] = [];
  let opcoes: Cli[] = [];
  let vigiaOk = false;
  if (verClientes && !semMigracao) {
    const [v, o] = await Promise.all([
      ctx.supabase.from("clients").select("id, name").eq("office_id", ctx.office.id).eq("vigiar_nome", true).order("name").limit(200),
      editarClientes
        ? ctx.supabase.from("clients").select("id, name").eq("office_id", ctx.office.id).eq("vigiar_nome", false).order("name").limit(500)
        : Promise.resolve({ data: [] as Cli[], error: null }),
    ]);
    vigiaOk = !v.error;
    vigiados = (v.data ?? []) as Cli[];
    opcoes = (o.data ?? []) as Cli[];
  }
  const linhas = (data ?? []) as Linha[];

  // Nomes de clientes que o DJEN mostra como ADVOGADO (marcados pelo cron da busca por nome). A busca por nome só
  // traz as publicações em que a pessoa é parte; para as de advogado, a OAB precisa entrar na assinatura.
  type NomeAdv = { id: string; name: string; nome_como_advogado_oab: string | null };
  let nomesAdv: NomeAdv[] = [];
  let oabsAtivas = 0;
  if (verClientes && !semMigracao) {
    const [na, ob] = await Promise.all([
      ctx.supabase.from("clients").select("id, name, nome_como_advogado_oab").eq("office_id", ctx.office.id)
        // A marca é refeita a cada busca semanal do nome: mais velha que 3 semanas = o nome saiu da busca (vigiar
        // desligado, cliente ganhou processo, nome trocado) e o aviso não vale mais.
        .gte("nome_como_advogado_em", new Date(Date.now() - 21 * 86_400_000).toISOString()).order("name").limit(20),
      ctx.supabase.from("oabs").select("uf, number, active").eq("office_id", ctx.office.id),
    ]);
    const doEscritorio = (ob.data ?? []) as { uf: string; number: string; active: boolean | null }[];
    oabsAtivas = doEscritorio.filter((o) => o.active !== false).length;
    const ativas = new Set(doEscritorio.filter((o) => o.active !== false).map((o) => chaveOabDjen(o.uf, o.number)));
    // Coluna ainda não criada (migração 20261218000100_1): sem aviso. OAB já ativa no escritório: aviso some.
    nomesAdv = na.error ? [] : ((na.data ?? []) as NomeAdv[]).filter((c) => {
      const [uf, num] = (c.nome_como_advogado_oab ?? "").split(" ");
      return !(uf && num && ativas.has(chaveOabDjen(uf, num)));
    });
  }
  const limiteOabs = planOabLimit(ctx.office.plan, ctx.office.extra_oabs);
  const cabeOab = oabsAtivas < limiteOabs;
  const comprarAdicional = !cabeOab && allowsExtraOabs(ctx.office.plan);

  return (
    <>
      <PageHeader overline="Publicações · busca por nome" title="Possíveis publicações"
        sub="Comunicações que citam o nome de um advogado do escritório sem a OAB cadastrada, ou o nome de um cliente vigiado. Confira e decida.">
        <Link href="/app/publicacoes" className="btn-ghost">Voltar para Publicações</Link>
      </PageHeader>

      {atrasados.length > 0 && (
        <div role="status" className="card mb-5 flex items-start gap-2 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">{atrasados.map(avisoSemPublicar).join(" · ")}</p>
            <p className="text-ink-2">Sem envio ao DJEN há mais de 3 dias úteis. Se esperava uma intimação, confira no site do tribunal.</p>
          </div>
        </div>
      )}

      {nomesAdv.length > 0 && (
        <div role="status" className="card mb-5 flex items-start gap-3 border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          <Scale size={16} aria-hidden className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold">
              {nomesAdv.length === 1
                ? <>O nome {nomesAdv[0].name} aparece no DJEN como advogado(a){nomesAdv[0].nome_como_advogado_oab ? <> (OAB {nomesAdv[0].nome_como_advogado_oab})</> : null}.</>
                : <>{nomesAdv.length} nomes vigiados aparecem no DJEN como advogado(a): {nomesAdv.map((c) => c.name + (c.nome_como_advogado_oab ? ` (OAB ${c.nome_como_advogado_oab})` : "")).join(", ")}.</>}
            </p>
            <p className="mt-0.5 text-ink-2">
              Aqui aparecem só as publicações em que a pessoa é parte do processo, não as em que ela atua como advogado(a).
              Se for a mesma pessoa e o escritório quiser receber essas publicações, inclua o número da OAB na assinatura.
              {!cabeOab && <> O plano {planName(ctx.office.plan)} já usa {limiteOabs === 1 ? "a 1 OAB incluída" : `as ${limiteOabs} OABs incluídas`}.</>}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {cabeOab ? (
                gerirOabs
                  ? <Link href="/app/escritorio?aba=captura" className="btn-primary">Incluir OAB</Link>
                  : <span className="text-caption text-muted">Peça a quem gerencia as OABs do escritório para incluir.</span>
              ) : verPlano ? (
                <Link href={comprarAdicional ? "/app/escritorio?aba=plano#oabs-adicionais" : "/app/escritorio?aba=plano#trocar-plano"} className="btn-primary">
                  {comprarAdicional ? "Contratar OAB adicional" : "Ver planos com mais OABs"}
                </Link>
              ) : (
                <span className="text-caption text-muted">
                  {comprarAdicional ? "Peça a quem gerencia o plano para incluir OABs adicionais." : "Peça a quem gerencia o plano para trocá-lo por um com mais OABs."}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <Tabs tabs={ABAS} current={aba} base="/app/publicacoes/possiveis" />

      {semMigracao ? (
        <Empty>Este recurso ainda está sendo ativado no seu ambiente. Volte mais tarde.</Empty>
      ) : error ? (
        <Empty>Não foi possível carregar agora. Atualize a página em instantes.</Empty>
      ) : linhas.length === 0 ? (
        <Empty ilustracao={<Lupa size={128} />} title={aba === "pendente" ? "Nada para conferir." : undefined}>
          {aba === "pendente"
            ? "Toda semana buscamos no DJEN o nome dos advogados e dos clientes vigiados. Pelo nome do cliente, só entram publicações em que ele é parte."
            : aba === "aceita" ? "Nenhuma possível publicação aceita ainda." : "Nenhuma possível publicação descartada."}
        </Empty>
      ) : (
        <ul className="space-y-3" aria-label="Possíveis publicações">
          {linhas.map((l) => (
            <li key={l.id} className="card transition-quick px-5 py-4 hover:shadow-raised">
              <div className="flex flex-wrap items-center gap-2 text-caption">
                <span className={`badge ${l.origem === "cliente" ? "border-tag-sky-line bg-tag-sky text-tag-sky-ink" : "border-tag-stone-line bg-tag-stone text-tag-stone-ink"}`}>
                  {l.origem === "cliente" ? "Nome do cliente" : "Nome do advogado"}
                </span>
                {l.tipo_comunicacao && <span className="badge border-line bg-sunken text-muted">{l.tipo_comunicacao}</span>}
                <span className="text-data text-muted">{dmy(l.data_disponibilizacao)}</span>
                {l.tribunal && <span className="text-data text-ink-2">· {l.tribunal}</span>}
              </div>
              <p className="mt-2 text-ui text-ink">
                <span className={l.numero_processo_mask ? "text-data text-ink" : undefined}>{l.numero_processo_mask ?? "Sem número de processo"}</span>
                {l.orgao && <span className="font-normal text-ink-2"> · {l.orgao}</span>}
              </p>
              <p className="mt-1 text-small text-ink-2">
                Nome encontrado: <strong>{l.nome_buscado}</strong>
                {l.client_id && <> · <Link className="btn-link" href={`/app/clientes/${l.client_id}`}>ver cliente</Link></>}
              </p>
              {l.trecho && <p className="mt-3 line-clamp-4 whitespace-pre-line border-l-2 border-line pl-3 font-serif text-[0.9375rem] leading-relaxed text-ink">{l.trecho}</p>}
              <div className="mt-3 flex flex-wrap items-start gap-2">
                {aba === "pendente" && podeTriar && (
                  <>
                    <ActionButton className="btn-primary" action={aceitarPossivel.bind(null, l.id)} doneText="Importada para Publicações.">
                      Aceitar
                    </ActionButton>
                    <ActionButton action={descartarPossivel.bind(null, l.id)} title="Não é do escritório (homônimo ou outro advogado)">
                      Descartar
                    </ActionButton>
                  </>
                )}
                {aba === "descartada" && podeTriar && (
                  <ActionButton action={reabrirPossivel.bind(null, l.id)}>Voltar para conferir</ActionButton>
                )}
                {aba === "aceita" && l.publication_id && (
                  <Link href={`/app/publicacoes/${l.publication_id}`} className="btn-ghost">
                    <FileText size={14} aria-hidden /> Abrir publicação
                  </Link>
                )}
                <a href={certidaoUrl(l.hash)} target="_blank" rel="noopener noreferrer" className="btn-ghost">
                  <ExternalLink size={14} aria-hidden /> Certidão no DJEN
                </a>
              </div>
              {aba === "pendente" && !podeTriar && (
                <p className="mt-2 text-caption text-muted">Sua função não permite aceitar ou descartar. Peça a um(a) sócio(a).</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {vigiaOk && (
        <section aria-labelledby="vigiados-titulo" className="card mt-8 p-5">
          <h2 id="vigiados-titulo" className="text-title-3 text-ink">Clientes com nome vigiado</h2>
          <p className="mt-1 text-small text-ink-2">
            Clientes sem processo já são vigiados. Aqui você inclui quem já tem processo e quer acompanhar citações novas pelo nome.
          </p>
          {vigiados.length === 0 ? (
            <p className="mt-3 text-small text-muted">Nenhum cliente marcado.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line" aria-label="Clientes com nome vigiado">
              {vigiados.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-small">
                  <Link className="btn-link" href={`/app/clientes/${c.id}`}>{c.name}</Link>
                  {editarClientes && (
                    <ActionButton action={definirVigiarNome.bind(null, c.id, false)} title={`Parar de vigiar o nome de ${c.name}`}>
                      Parar de vigiar
                    </ActionButton>
                  )}
                </li>
              ))}
            </ul>
          )}
          {editarClientes && opcoes.length > 0 && (
            <ActionForm action={vigiarNomeForm} submitLabel="Vigiar nome" className="mt-3 flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm">
                <span>Cliente</span>
                <select name="client_id" className="input min-w-64" defaultValue="" required>
                  <option value="" disabled>Escolha um cliente</option>
                  {opcoes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </ActionForm>
          )}
        </section>
      )}
    </>
  );
}
