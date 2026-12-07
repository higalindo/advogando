import { rotuloOab } from "@/lib/oab-formato";
import Link from "@/components/link";
import { Check, Clock } from "lucide-react";
import { planOabLimit, allowsExtraOabs } from "@/lib/plans";
import { IncluirOabCampos } from "./incluir-oab";
import { hojeBR } from "@/lib/sync";
import { dmy, addDiasISO, Empty, SectionHeader } from "@/components/app/bits";
import { Pasta } from "@/components/illustrations";
import { ActionButton, ActionForm } from "@/components/app/action";
import { addOabWithOwner, setOabActive } from "../../../_actions/escritorio";
import { SyncNowButton, OabOwnerSelect, FocoInicial } from "../client";
import { proximaConferencia, haQuanto } from "../lib";
import { quando, type EscCtx } from "./types";
import { CapturaFontes } from "./captura-fontes";
import { ultimoHorarioPrevisto } from "../djen-saude";
import { podeRemoverOab, rotuloLiberacao } from "@/lib/oab-permanencia";

type OabRow = {
  id: string; uf: string; number: string; holder_name: string | null; verified: boolean; verified_source: string | null;
  active: boolean; last_synced_at: string | null; first_backfill_done: boolean; owner_id?: string | null;
  // colunas das migrações 20261205000001/2; ausentes se ainda não aplicadas
  synced_until?: string | null; last_sync_trigger?: string | null; last_sync_error?: string | null;
  last_sync_ok_at?: string | null; last_manual_sync_at?: string | null;
  created_at?: string | null; ativada_em?: string | null;
};

const GATILHO: Record<string, string> = { cron: "automática", manual: "manual", admin: "pelo suporte", onboarding: "no cadastro" };

export async function CapturaTab({ ctx }: { ctx: EscCtx }) {
  const { supabase, office, perms } = ctx;
  const canManage = perms.has("oab.gerenciar");
  // item 15: qualquer função padrão busca (limite de 1 por dia no escritório); o escritório pode tirar de uma função
  const canBuscar = perms.has("captura.buscar");
  const [oabsRes, membersRes] = await Promise.all([
    supabase.from("oabs").select("*").eq("office_id", office.id).order("created_at"),
    supabase.from("office_members").select("user_id, profiles(full_name, email)").eq("office_id", office.id),
  ]);
  const oabs = (oabsRes.data ?? []) as unknown as OabRow[];
  // "Ver a captura de todas as OABs": sem esse acesso, a lista mostra só as OABs ligadas à pessoa (o total do plano continua do escritório)
  const verTodas = canManage || perms.has("captura.todas");
  const listadas = verTodas ? oabs : oabs.filter((o) => o.owner_id === ctx.user.id);
  const people = ((membersRes.data ?? []) as unknown as { user_id: string; profiles: { full_name: string | null; email: string } | null }[])
    .map((m) => ({ id: m.user_id, name: m.profiles?.full_name || m.profiles?.email || "Pessoa" }));
  const nome = (id?: string | null) => people.find((p) => p.id === id)?.name ?? null;

  const limit = planOabLimit(office.plan, office.extra_oabs);
  const activeCount = oabs.filter((o) => o.active).length;
  const ultimaManual = oabs.map((o) => o.last_manual_sync_at).filter((x): x is string => !!x).sort().pop() ?? null;
  // 1 busca manual por dia no escritório (dia de Brasília): usada hoje → botões desligados até amanhã.
  const manualUsadaHoje = !!ultimaManual && new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ultimaManual)) === hojeBR();
  const prox = proximaConferencia();

  // Volume em 30 dias por OAB (item 103). Ordem de preferência:
  //  1. RPC oab_volume (migração 20261206000008): uma consulta, conta pela publication_oabs (publicação que cita várias OABs conta em cada uma);
  //  2. sem a RPC: contagem por OAB na publication_oabs;
  //  3. sem a tabela: publications.oab_id.
  const since = addDiasISO(hojeBR(), -30);
  const volume = new Map<string, number>();
  const ultimaPub = new Map<string, string>();
  if (oabs.length) {
    const rpc = await supabase.rpc("oab_volume", { p_office: office.id, p_desde: since });
    if (!rpc.error && Array.isArray(rpc.data)) {
      for (const r of rpc.data as { oab_id: string; recentes: number | string; ultima: string | null }[]) {
        volume.set(r.oab_id, Number(r.recentes) || 0);
        if (r.ultima) ultimaPub.set(r.oab_id, r.ultima);
      }
      oabs.forEach((o) => { if (!volume.has(o.id)) volume.set(o.id, 0); });
    } else {
      const viaPivot = async (id: string) => {
        const r = await supabase.from("publication_oabs").select("publication_id, publications!inner(data_disponibilizacao)", { count: "exact", head: true })
          .eq("oab_id", id).gte("publications.data_disponibilizacao", since);
        return r.error ? null : r.count ?? 0;
      };
      const viaOabId = async (id: string) => {
        const f = await supabase.from("publications").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("oab_id", id).gte("data_disponibilizacao", since);
        return f.count ?? 0;
      };
      const first = await viaPivot(oabs[0].id); // descobre se a tabela publication_oabs já existe
      const fn = first === null ? viaOabId : async (id: string) => (await viaPivot(id)) ?? 0;
      const counts = await Promise.all(oabs.map((o, i) => (i === 0 && first !== null ? Promise.resolve(first) : fn(o.id))));
      oabs.forEach((o, i) => volume.set(o.id, counts[i]));
    }
  }
  const { count: naCaixa } = await supabase.from("publications").select("id", { count: "exact", head: true }).eq("office_id", office.id).gte("data_disponibilizacao", since);
  const somaOabs = [...volume.values()].reduce((s, n) => s + n, 0);
  // Publicações abertas (ainda não lidas nem arquivadas) na caixa, sem limite de data.
  const { count: abertas } = await supabase.from("publications").select("id", { count: "exact", head: true }).eq("office_id", office.id).eq("status", "nova");
  // "Busca em dia": carga inicial feita, sem erro e conferida desde o último horário previsto (com folga).
  const limiteEmDia = ultimoHorarioPrevisto().getTime() - 75 * 60_000;
  const emDia = (o: OabRow) => o.active && !!o.first_backfill_done && !o.last_sync_error?.trim() && !!o.last_synced_at && Date.parse(o.last_synced_at) >= limiteEmDia;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-3">
        {/* Três blocos de mesma largura, conteúdo centralizado em cada um (no celular, empilhados à esquerda). */}
        <div className="card grid gap-4 p-5 text-sm sm:grid-cols-3 sm:divide-x sm:divide-line sm:text-center [&>div]:sm:px-4">
          <div>
            <p className="eyebrow">OABs</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums tracking-[-0.01em] text-ink">{activeCount}<span className="text-muted">/{limit}</span></p>
            <p className="text-small text-muted">monitoradas no plano</p>
          </div>
          <div>
            <p className="eyebrow">Próxima conferência</p>
            <p className="mt-1.5 flex items-center gap-1.5 sm:justify-center font-mono text-2xl font-semibold tabular-nums tracking-[-0.01em] text-ink"><Clock size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden />{activeCount ? prox.texto : "—"}</p>
            <p className="text-small text-muted">Busca automática diária. Se precisar, peça uma busca manual abaixo.</p>
          </div>
          <div>
            <p className="eyebrow">Últimos 30 dias</p>
            <p className="mt-1.5 text-2xl font-semibold text-ink"><span className="font-mono tabular-nums tracking-[-0.01em]">{(naCaixa ?? 0).toLocaleString("pt-BR")}</span> <span className="text-body font-normal text-ink-2">recebidas</span></p>
            <p className="mt-1 text-small text-ink-2">Na caixa: <span className="font-mono tabular-nums">{(abertas ?? 0).toLocaleString("pt-BR")}</span> {(abertas ?? 0) === 1 ? "aberta" : "abertas"}</p>
            <p className="text-small text-muted">
              {somaOabs > (naCaixa ?? 0) ? `Somando as OABs dá ${somaOabs}: publicação que cita mais de uma OAB do escritório entra uma vez só.` : "Publicação que cita mais de uma OAB entra uma vez só."}
            </p>
          </div>
        </div>

        {activeCount > 0 && canBuscar && (
          <div className="card flex flex-wrap items-center gap-3 p-4 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">Buscar publicações agora</p>
              <p className="text-small text-muted">Consulta o DJEN na hora para todas as OABs ativas. {manualUsadaHoje ? `A busca manual de hoje já foi usada (${quando(ultimaManual)}). Libera de novo amanhã; a busca automática diária continua normalmente.` : `Qualquer pessoa da equipe pode usar; 1 busca manual por dia no escritório.${ultimaManual ? ` Última: ${quando(ultimaManual)}.` : ""}`}</p>
            </div>
            {manualUsadaHoje ? <span className="btn-ghost cursor-not-allowed text-muted" aria-disabled="true">Usada hoje</span> : <SyncNowButton label="Buscar agora" />}
          </div>
        )}

        {!verTodas && oabs.length > listadas.length && (
          <p role="note" className="mt-6 rounded-lg border border-line bg-sunken/60 px-3 py-2 text-small text-ink-2">Você vê aqui só as OABs ligadas a você. A situação das demais fica com quem tem o acesso “Ver a captura de todas as OABs”.</p>
        )}
        {listadas.length ? (
          <>
          <SectionHeader id="h-oabs" className="mt-6" title={verTodas ? "OABs monitoradas" : "Suas OABs monitoradas"} count={listadas.length} voice="Cada OAB traz as publicações do DJEN para a caixa." />
          <ul className="card divide-y divide-line" aria-labelledby="h-oabs">
            {listadas.map((o) => {
              const gatilho = o.last_sync_trigger ? GATILHO[o.last_sync_trigger] ?? o.last_sync_trigger : null;
              const erro = o.last_sync_error?.trim() || null;
              const v = volume.get(o.id) ?? 0;
              return (
                <li key={o.id} className="flex flex-wrap items-start gap-3 px-5 py-4 text-sm">
                  <div className="min-w-0 flex-1 basis-full sm:basis-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="mono font-semibold text-ink">{rotuloOab(o.uf, o.number)}</span>
                      {!o.active && <span className="badge border-line bg-sunken text-muted">pausada</span>}
                      {o.active && !o.first_backfill_done && <span className="badge border-info/30 bg-info-50 text-info">carga inicial em andamento</span>}
                      {erro && <span className="badge border-danger/30 bg-danger-50 text-danger">erro na última busca</span>}
                      {emDia(o) && <span className="badge border-brand/30 bg-brand-50 text-brand-700"><Check size={12} aria-hidden />Busca em dia</span>}
                    </p>
                    <p className="text-small text-muted">{o.holder_name ?? "Titular não identificado"} · {o.verified ? `conferida (${o.verified_source})` : "conferência pendente"}</p>
                    <dl className="mt-2.5 grid gap-x-5 gap-y-1 text-small tabular sm:grid-cols-2 [&_dd]:font-mono [&_dd]:text-[0.75rem] [&_dd]:text-ink-2">
                      <div className="flex gap-1"><dt className="text-muted">Última busca:</dt><dd>{o.last_synced_at ? `${haQuanto(o.last_synced_at)}` : "nenhuma ainda"}{gatilho ? ` (${gatilho})` : ""}</dd></div>
                      {o.last_sync_ok_at !== undefined && <div className="flex gap-1"><dt className="text-muted">Última sem erro:</dt><dd>{quando(o.last_sync_ok_at) ?? "—"}</dd></div>}
                      {o.synced_until && <div className="flex gap-1"><dt className="text-muted">Coberto até:</dt><dd>{dmy(o.synced_until)}</dd></div>}
                      {o.last_manual_sync_at && <div className="flex gap-1"><dt className="text-muted">Última busca manual:</dt><dd>{quando(o.last_manual_sync_at)}</dd></div>}
                      <div className="flex gap-1"><dt className="text-muted">Em 30 dias:</dt><dd>{v === 1 ? "1 publicação" : `${v.toLocaleString("pt-BR")} publicações`}</dd></div>
                      {ultimaPub.get(o.id) && <div className="flex gap-1"><dt className="text-muted">Última publicação:</dt><dd>{dmy(ultimaPub.get(o.id))}</dd></div>}
                      <div className="flex gap-1"><dt className="text-muted">Pessoa:</dt><dd>{nome(o.owner_id) ?? "não definida"}</dd></div>
                    </dl>
                    {erro && <p role="status" className="mt-2.5 rounded-lg border border-danger/25 bg-danger-50 px-3 py-2 text-small text-danger">{erro.slice(0, 300)}</p>}
                  </div>
                  <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
                    {canManage && o.owner_id !== undefined && <OabOwnerSelect oabId={o.id} value={o.owner_id ?? null} people={people} />}
                    <div className="flex flex-wrap items-start gap-2">
                      {o.active && canBuscar && !manualUsadaHoje && <SyncNowButton oabId={o.id} label="Buscar esta" small />}
                      {canManage && (() => {
                        // Regra de 1 mês: antes disso a OAB ativa não pode ser pausada (o servidor também confere).
                        const lib = podeRemoverOab(o);
                        if (o.active && !lib.pode) return <span className="btn-ghost cursor-not-allowed px-3 py-1.5 text-small text-muted" title="Cada OAB fica pelo menos 1 mês no escritório depois de incluída ou reativada." aria-disabled="true">{rotuloLiberacao(lib.liberaEm)}</span>;
                        return <ActionButton action={setOabActive.bind(null, o.id, !o.active)} confirm={o.active ? `Pausar a ${rotuloOab(o.uf, o.number)}? Publicações dela deixam de chegar e a vaga do plano fica livre. Se reativar, ela volta a ficar pelo menos 1 mês.` : "Reativar esta OAB? Depois de reativada, ela fica pelo menos 1 mês antes de poder ser pausada de novo."} className="btn-ghost px-3 py-1.5 text-small">{o.active ? "Pausar" : "Reativar"}</ActionButton>;
                      })()}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          </>
        ) : oabs.length ? null : (
          <Empty ilustracao={<Pasta size={120} />} title="Nenhuma OAB monitorada ainda">
            {canManage ? "Inclua a primeira em “Incluir OAB” para começar a receber as publicações do DJEN." : "Peça a um(a) sócio(a) para incluir a OAB do escritório."}
          </Empty>
        )}
        <p className="text-small text-muted">Com a pessoa definida, os prazos sugeridos das publicações desta OAB já nascem com ela como responsável.</p>
        <CapturaFontes ctx={ctx} oabs={listadas} />
      </div>
      {canManage && (
        <div className="card h-fit p-5 lg:sticky lg:top-20">
          <h2 className="text-title-3 text-ink">Incluir OAB</h2>
          <p className="mt-1 text-sm text-muted">
            Conferimos a inscrição e mostramos o titular para você confirmar. Pode ser a OAB de qualquer advogado do escritório. Na primeira busca trazemos os últimos 30 dias; o que já chegar com o prazo vencido vai direto para Lidas, sem alerta. Cada OAB incluída fica pelo menos 1 mês antes de poder ser pausada para liberar a vaga.
            {activeCount >= limit && !allowsExtraOabs(office.plan) ? <> Seu plano chegou ao limite de OABs. {perms.has("plano.ver") ? <><Link className="font-semibold underline" href="/app/escritorio?aba=plano#trocar-plano">Troque de plano</Link> para incluir mais.</> : "Peça a quem gerencia o plano para trocá-lo."}</> : ""}
            {activeCount >= limit && allowsExtraOabs(office.plan) ? <> Todas as OABs do plano estão em uso. {perms.has("plano.ver") ? <><Link className="font-semibold underline" href="/app/escritorio?aba=plano#oabs-adicionais">Inclua OABs adicionais</Link> para monitorar mais.</> : "Peça a quem gerencia o plano para incluir OABs adicionais."}</> : ""}
          </p>
          <FocoInicial id="oab-uf" />
          <ActionForm action={addOabWithOwner} submitLabel="Conferir e incluir" className="mt-3 space-y-2">
            <IncluirOabCampos />
            <label className="block text-sm font-medium text-ink">
              <span className="label">De quem é</span>
              <select name="owner_id" className="input" defaultValue="">
                <option value="">Definir depois</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          </ActionForm>
        </div>
      )}
    </div>
  );
}
