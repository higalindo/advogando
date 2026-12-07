import { numeroOab } from "@/lib/oab-formato";
import Link from "@/components/link";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { requireOffice } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { planOabLimit } from "@/lib/plans";
import { escritorioComCaptura, oabsDentroDoLimite, type EscritorioCaptura } from "@/lib/djen-acesso";
import { progressoCarteira, resumoPartes, CARTEIRA_DIAS, type ParteCarteira } from "@/lib/carteira-regras";
import { PageHeader, Empty, dmy } from "@/components/app/bits";
import { Pasta } from "@/components/illustrations";
import { MontarLista, ProgressoLista, ListaCarteira, DescartarLista, type ItemTela } from "./carteira-client";

export const metadata: Metadata = { title: "Trazer a carteira pela OAB" };
// A ação de montar processa o primeiro trecho em segundo plano (after) por até ~90 s.
export const maxDuration = 120;

/** Itens carregados por lista (OAB com mais processos: a lista mostra os mais recentes). */
const ITENS_MAX = 2000;

type Job = {
  id: string; oab_id: string | null; oab_uf: string; oab_numero: string; origem: string; status: string; fase: string;
  dias: number; desde: string; ate: string; fila: unknown; chamadas_djen: number; comunicacoes: number; processos: number;
  truncado: boolean; aviso: string | null; erro: string | null; lease_ate: string | null; created_at: string; updated_at: string;
  concluido_em: string | null; importado_em: string | null;
};

const STATUS: Record<string, string> = {
  montando: "Montando", pronta: "Pronta para importar", concluida: "Importada", erro: "Não terminou", cancelada: "Descartada",
};

const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default async function CarteiraPelaOab({ searchParams }: { searchParams: Promise<{ lista?: string; oab?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireOffice();
  const { supabase, office } = ctx;
  const voltar = <Link href="/app/processos" className="btn-ghost inline-flex items-center gap-1.5"><ArrowLeft size={14} aria-hidden />Processos</Link>;
  const titulo = "Trazer a carteira pela OAB";
  const sub = <>Procuramos nas publicações do DJEN dos últimos {CARTEIRA_DIAS} dias os processos em que a OAB aparece e completamos com o DataJud. <span className="font-voice">Você confere e escolhe o que importar.</span></>;

  if (!(await can(ctx, "processo.criar"))) {
    return (
      <>
        <PageHeader title={titulo} sub={sub}>{voltar}</PageHeader>
        <Empty ilustracao={<Pasta size={120} />} title="Sua função não cadastra processos.">Peça a um(a) sócio(a) para trazer a carteira ou para liberar &quot;Cadastrar processo&quot; na sua função.</Empty>
      </>
    );
  }

  // OABs ativas que cabem no plano (mesma ordem da captura)
  const [{ data: oabsRaw }, jobsRes] = await Promise.all([
    supabase.from("oabs").select("id, uf, number, holder_name, active, created_at").eq("office_id", office.id).eq("active", true)
      .order("created_at", { ascending: true }).order("id").limit(200),
    supabase.from("carteira_jobs")
      .select("id, oab_id, oab_uf, oab_numero, origem, status, fase, dias, desde, ate, fila, chamadas_djen, comunicacoes, processos, truncado, aviso, erro, lease_ate, created_at, updated_at, concluido_em, importado_em")
      .eq("office_id", office.id).order("created_at", { ascending: false }).limit(30),
  ]);
  if (jobsRes.error) {
    return (
      <>
        <PageHeader title={titulo} sub={sub}>{voltar}</PageHeader>
        <Empty ilustracao={<Pasta size={120} />} title="Disponível em breve.">Esta função fica disponível depois da atualização do banco.</Empty>
      </>
    );
  }
  const off = office as unknown as EscritorioCaptura & { plan?: string | null; extra_oabs?: number | null };
  const oabs = oabsDentroDoLimite((oabsRaw ?? []) as { id: string; uf: string; number: string; holder_name: string | null; created_at: string | null }[],
    planOabLimit(off.plan ?? "", off.extra_oabs ?? 0));
  const comCaptura = escritorioComCaptura(off);
  const jobs = (jobsRes.data ?? []) as Job[];

  // Lista aberta: a pedida (?lista=), senão a mais recente que não foi descartada
  const pedida = sp.lista && /^[0-9a-f-]{36}$/i.test(sp.lista) ? jobs.find((j) => j.id === sp.lista) : undefined;
  const aberta = pedida ?? jobs.find((j) => j.status === "montando" || j.status === "pronta") ?? null;

  let itens: ItemTela[] = [];
  let totalItens = 0;
  if (aberta && (aberta.status === "pronta" || aberta.status === "concluida")) {
    const { data, count } = await supabase.from("carteira_itens")
      .select("id, numero, numero_mask, tribunal, classe, assunto, orgao, partes, ultima_pub, qtd_pubs, datajud_status, status, process_id", { count: "exact" })
      .eq("office_id", office.id).eq("job_id", aberta.id)
      .order("ultima_pub", { ascending: false, nullsFirst: false }).order("numero").limit(ITENS_MAX);
    totalItens = count ?? 0;
    const linhas = (data ?? []) as {
      id: string; numero: string; numero_mask: string | null; tribunal: string | null; classe: string | null; assunto: string | null; orgao: string | null;
      partes: ParteCarteira[] | null; ultima_pub: string | null; qtd_pubs: number; datajud_status: string | null; status: string; process_id: string | null;
    }[];
    // Já cadastrados no escritório (por número), inclusive os que entraram depois que a lista ficou pronta
    const cadastrados = new Map<string, string>();
    const nums = linhas.map((l) => l.numero);
    for (let i = 0; i < nums.length; i += 200) {
      const { data: procs } = await supabase.from("processes").select("id, numero").eq("office_id", office.id).in("numero", nums.slice(i, i + 200));
      for (const p of (procs ?? []) as { id: string; numero: string }[]) cadastrados.set(p.numero, p.id);
    }
    itens = linhas.map((l) => ({
      id: l.id, numero: l.numero, numeroMask: l.numero_mask ?? l.numero, tribunal: l.tribunal, classe: l.classe, assunto: l.assunto, orgao: l.orgao,
      partes: resumoPartes(Array.isArray(l.partes) ? l.partes : []), ultimaPub: l.ultima_pub, qtdPubs: l.qtd_pubs,
      semDatajud: l.datajud_status === "nao_encontrado" || l.datajud_status === "sem_indice",
      situacao: l.status === "importado" ? "importado" : cadastrados.has(l.numero) ? "cadastrado" : l.status === "ignorado" ? "ignorado" : "pendente",
      processId: l.process_id ?? cadastrados.get(l.numero) ?? null,
    }));
  }

  const ultimaPorOab = new Map<string, Job>();
  for (const j of jobs) if (j.oab_id && !ultimaPorOab.has(j.oab_id)) ultimaPorOab.set(j.oab_id, j);
  const parada = !!aberta && aberta.status === "montando" && (!aberta.lease_ate || Date.parse(aberta.lease_ate) < Date.now());

  return (
    <>
      <PageHeader title={titulo} sub={sub}>{voltar}</PageHeader>

      {!comCaptura && (
        <p role="status" className="mb-4 rounded-[14px] border border-warn/40 bg-warn-50 px-4 py-3 text-small text-ink">
          Disponível com a assinatura ou o teste grátis com cartão ativos. Enquanto isso, as publicações dos últimos 30 dias da OAB já entram sozinhas.
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[320px_minmax(0,1fr)] [&>*]:min-w-0">
        <aside className="space-y-4">
          <section className="card p-5" aria-labelledby="oabs-t">
            <h2 id="oabs-t" className="text-overline text-ink-2">OABs do escritório</h2>
            {oabs.length ? (
              <ul className="mt-3 space-y-3">
                {oabs.map((o) => {
                  const ult = ultimaPorOab.get(o.id);
                  return (
                    <li key={o.id} className="rounded-[12px] border border-line p-3">
                      <p className="font-mono text-ui text-ink">{o.uf} {numeroOab(o.number)}</p>
                      {o.holder_name && <p className="text-small text-ink-2">{o.holder_name}</p>}
                      {ult && (
                        <p className="mt-1 text-caption text-muted">
                          <Link href={`/app/processos/carteira?lista=${ult.id}`} className="btn-link">{STATUS[ult.status] ?? ult.status}</Link>
                          {" · "}{dataHora(ult.created_at)}
                        </p>
                      )}
                      {comCaptura && <MontarLista oabId={o.id} rotulo={`${o.uf} ${numeroOab(o.number)}`} />}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-small text-ink-2">
                Nenhuma OAB ativa. Inclua a OAB em <Link href="/app/escritorio?aba=captura" className="btn-link">Escritório › Captura</Link>.
              </p>
            )}
            <p className="mt-3 text-caption text-muted">
              Uma lista por OAB a cada 24 horas. O DJEN só traz processos com publicação no período: os que ficaram parados podem não aparecer.
            </p>
          </section>

          {jobs.length > 1 && (
            <section className="card p-5" aria-labelledby="hist-t">
              <h2 id="hist-t" className="text-overline text-ink-2">Listas anteriores</h2>
              <ul className="mt-3 space-y-1.5 text-small">
                {jobs.slice(0, 10).map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-x-2">
                    <Link href={`/app/processos/carteira?lista=${j.id}`} className={`btn-link ${aberta?.id === j.id ? "font-semibold" : ""}`} aria-current={aberta?.id === j.id ? "page" : undefined}>
                      {j.oab_uf} {j.oab_numero}
                    </Link>
                    <span className="text-muted">{STATUS[j.status] ?? j.status} · {dataHora(j.created_at)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>

        <section aria-labelledby="lista-t" className="min-w-0">
          {!aberta ? (
            <Empty ilustracao={<Pasta size={120} />} title="Nenhuma lista ainda.">
              Escolha uma OAB e toque em &quot;Montar lista&quot;. Leva alguns minutos; você pode sair desta página e avisamos quando ficar pronta.
            </Empty>
          ) : (
            <div className="card p-5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0">
                  <h2 id="lista-t" className="text-title-3 text-ink">OAB <span className="font-mono">{aberta.oab_uf} {aberta.oab_numero}</span></h2>
                  <p className="text-small text-muted">
                    Publicações de {dmy(aberta.desde)} a {dmy(aberta.ate)} · {STATUS[aberta.status] ?? aberta.status}
                    {aberta.origem === "oab_incluida" ? " · começou ao incluir a OAB" : ""}
                  </p>
                </div>
                {(aberta.status === "montando" || aberta.status === "pronta" || aberta.status === "erro") && (
                  <span className="ml-auto"><DescartarLista jobId={aberta.id} /></span>
                )}
              </div>

              {aberta.aviso && <p role="note" className="mt-3 rounded-[12px] border border-info/30 bg-info-50 px-3 py-2 text-small text-ink">{aberta.aviso}</p>}

              {aberta.status === "montando" && (
                <ProgressoLista jobId={aberta.id} progresso={progressoCarteira(aberta)} fase={aberta.fase}
                  comunicacoes={aberta.comunicacoes} parada={parada} />
              )}
              {aberta.status === "erro" && (
                <p role="alert" className="mt-4 rounded-[12px] border border-danger/30 bg-danger-50 px-3 py-2 text-small text-danger-700">
                  {aberta.erro ?? "A lista não terminou."} {comCaptura && aberta.oab_id ? "Monte de novo pela OAB ao lado." : ""}
                </p>
              )}
              {aberta.status === "cancelada" && <p className="mt-4 text-small text-muted">Esta lista foi descartada. Os processos já importados continuam cadastrados.</p>}
              {(aberta.status === "pronta" || aberta.status === "concluida") && (
                <ListaCarteira jobId={aberta.id} itens={itens} total={totalItens} limite={ITENS_MAX} />
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
