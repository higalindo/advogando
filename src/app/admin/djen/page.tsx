import { rotuloOab } from "@/lib/oab-formato";
import { requirePlatformAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { hojeBR } from "@/lib/sync";
import { ActionButton } from "@/components/app/action";
import { runSyncNow } from "../actions";
import { rodarRechecagem, rodarAndamentos, classificarSemCategoriaLote } from "../actions-djen";
import { H1, Table, Stat, dt } from "../ui";
import { RepararTextos } from "./reparar-textos";
import { LiberacaoEdicao } from "./liberacao";

export const metadata = { title: "Captura DJEN" };
export const maxDuration = 300;
export const preferredRegion = "gru1";

type Recheck = { dia?: string; inicio?: string; cursor?: string; concluido?: boolean; verificados?: number; cancelados?: number; atualizado_em?: string; erro?: string | null };
type TribunalRead = { fonte: string; tribunal: string; last_ok_at: string | null; last_error_at: string | null; last_error: string | null; lidos_ultima_rodada: number; erros_ultima_rodada: number };
type OabPresa = { id: string; uf: string; number: string; djen_stuck_day: string | null; djen_stuck_runs: number; djen_dias_pulados: string[] | null; last_sync_error: string | null };

const COLS_PRESA = "id, uf, number, djen_stuck_day, djen_stuck_runs, djen_dias_pulados, last_sync_error";

const dmy = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");

export default async function AdminDjen() {
  await requirePlatformAdmin();
  const sb = createAdminClient();
  const since = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const datajudOn = !!process.env.DATAJUD_API_KEY?.trim();
  const [
    { data: runs }, { count: oabsAtivas }, { count: atrasadas }, { count: filaIa }, { count: errosIa },
    { count: textosAntigos }, { data: recheckCfg }, { data: leituras }, { data: paradas }, { data: comPulados }, { count: semCategoria },
  ] = await Promise.all([
    sb.from("djen_sync_runs").select("*").order("started_at", { ascending: false }).limit(60),
    sb.from("oabs").select("id", { count: "exact", head: true }).eq("active", true),
    sb.from("oabs").select("id", { count: "exact", head: true }).eq("active", true).or(`last_synced_at.is.null,last_synced_at.lt.${since}`),
    sb.from("publications").select("id", { count: "exact", head: true }).in("ai_status", ["pending", "processing"]),
    sb.from("publications").select("id", { count: "exact", head: true }).eq("ai_status", "error").gte("ai_attempts", 3),
    sb.from("publications").select("id", { count: "exact", head: true }).is("meio", null),
    sb.from("site_settings").select("value").eq("key", "djen_recheck").maybeSingle(),
    sb.from("tribunal_reads").select("*").eq("fonte", "datajud").order("tribunal").limit(200),
    // Duas consultas simples (em vez de or() com array vazio) e junta por id
    sb.from("oabs").select(COLS_PRESA).eq("active", true).not("djen_stuck_day", "is", null).limit(50),
    sb.from("oabs").select(COLS_PRESA).eq("active", true).neq("djen_dias_pulados", "{}").limit(50),
    sb.from("publications").select("id", { count: "exact", head: true }).is("categoria", null).eq("ativo", true).not("ai_status", "in", "(pending,processing)"),
  ]);
  const recheck = (recheckCfg?.value ?? null) as Recheck | null;
  const reads = (leituras ?? []) as TribunalRead[];
  const travadas = [...new Map(([...(paradas ?? []), ...(comPulados ?? [])] as OabPresa[]).map((o) => [o.id, o] as const)).values()];
  const hoje = hojeBR();
  const recheckFeitoHoje = !!recheck?.concluido && recheck?.dia === hoje;

  return (
    <>
      <div className="flex flex-wrap items-end gap-3"><H1 desc="Busca automática das publicações por OAB, rechecagens e leitura de andamentos.">Captura do DJEN</H1>
        <div className="mb-6 ml-auto"><ActionButton action={runSyncNow} className="btn-primary" doneText="Feito." confirm="Rodar a captura agora? Pode levar alguns minutos (limite de 20 consultas por janela no DJEN).">Rodar agora</ActionButton></div>
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="OABs ativas" value={oabsAtivas ?? 0} />
        <Stat label="Sem busca há 3h+" value={atrasadas ?? 0} sub="normal fora do horário (20h–8h24) e no fim de semana" />
        <Stat label="Fila de IA" value={filaIa ?? 0} />
        <Stat label="Falhas de IA (3 tentativas)" value={errosIa ?? 0} />
      </div>

      <LiberacaoEdicao />

      <section aria-labelledby="manutencao" className="mb-10 space-y-3">
        <h2 id="manutencao" className="text-heading text-ink">Manutenção</h2>
        <RepararTextos pendentes={textosAntigos ?? 0} />

        <div className="card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-ui font-semibold text-ink">Categoria das publicações</p>
              <p className="mt-0.5 text-small text-muted">
                {(semCategoria ?? 0) > 0
                  ? `${semCategoria} publicação(ões) já lida(s) sem categoria (gravadas antes da triagem). Cada clique classifica até 1.000.`
                  : "Todas as publicações lidas têm categoria."}
              </p>
            </div>
            <ActionButton action={classificarSemCategoriaLote} disabled={(semCategoria ?? 0) === 0}
              confirm={`Classificar até ${Math.min(semCategoria ?? 0, 1000).toLocaleString("pt-BR")} de ${(semCategoria ?? 0).toLocaleString("pt-BR")} publicação(ões) sem categoria, em todos os escritórios? A categoria muda a triagem que os advogados veem.`}>Classificar agora</ActionButton>
          </div>
        </div>

        <div className="card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-ui font-semibold text-ink">Rechecagem de cancelamentos</p>
              <p className="mt-0.5 text-small text-muted">
                Uma vez por dia, reconsulta no DJEN os processos com publicação nos últimos 30 dias e aplica cancelamentos (prazo, agenda e tarefas abertas).
              </p>
              <p className="mt-2 text-small text-ink-2">
                {recheck?.dia
                  ? <>Ciclo iniciado em {dmy(recheck.inicio ?? recheck.dia)}: {recheck.concluido ? <span className="text-brand">concluído em {dmy(recheck.dia)}</span> : <span className="text-warn">em andamento</span>} · {recheck.verificados ?? 0} processos · {recheck.cancelados ?? 0} cancelamentos aplicados · atualizado {dt(recheck.atualizado_em)}</>
                  : "Ainda não rodou."}
              </p>
              {recheck?.erro && <p className="mt-1 text-caption text-danger">Último erro: {recheck.erro}</p>}
              {recheckFeitoHoje && <p id="recheck-feito" className="mt-1 text-caption text-muted">O ciclo de hoje já terminou. Para rodar de novo, use &quot;Recomeçar o dia&quot;.</p>}
            </div>
            <ActionButton action={rodarRechecagem.bind(null, false)} disabled={recheckFeitoHoje} describedBy={recheckFeitoHoje ? "recheck-feito" : undefined}
              confirm="Rodar a rechecagem agora? Usa o mesmo limite de consultas do DJEN que a captura.">Continuar agora</ActionButton>
            <ActionButton action={rodarRechecagem.bind(null, true)} confirm="Recomeçar a rechecagem de hoje do início?">Recomeçar o dia</ActionButton>
          </div>
        </div>

        {travadas.length > 0 && (
          <div className="card p-4">
            <p className="text-ui font-semibold text-ink">OABs com dia de volume muito grande</p>
            <p className="mt-0.5 text-small text-muted">A leitura retoma da página em que parou. Depois de 3 rodadas sem concluir, o dia é pulado e o escritório recebe o aviso na tela de Captura.</p>
            <ul className="mt-3 space-y-1.5 text-small text-ink-2">
              {travadas.map((o) => (
                <li key={o.id}>
                  <span className="text-data text-ink">{rotuloOab(o.uf, o.number)}</span>
                  {o.djen_stuck_day && <> · parada em {dmy(o.djen_stuck_day)} ({o.djen_stuck_runs} rodada{o.djen_stuck_runs === 1 ? "" : "s"})</>}
                  {(o.djen_dias_pulados ?? []).length > 0 && <> · dias pulados: {(o.djen_dias_pulados ?? []).map((d) => dmy(d)).join(", ")}</>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-ui font-semibold text-ink">Andamentos (DataJud/CNJ)</p>
              <p className="mt-0.5 text-small text-muted">
                {datajudOn
                  ? "Lê diariamente os andamentos dos processos ativos na API pública do DataJud."
                  : "Desligado: defina DATAJUD_API_KEY (chave pública divulgada pelo CNJ) no ambiente."}
              </p>
            </div>
            <ActionButton action={rodarAndamentos} disabled={!datajudOn} confirm="Ler andamentos no DataJud agora? Pode levar alguns minutos.">Ler andamentos agora</ActionButton>
          </div>
          {reads.length > 0 && (
            <div className="relative mt-4 overflow-x-auto rounded-lg border border-line">
              <table className="data-table">
                <caption className="sr-only">Situação da leitura por tribunal</caption>
                <thead>
                  <tr><th scope="col">Tribunal</th><th scope="col">Última leitura ok</th><th scope="col">Lidos / erros (última rodada)</th><th scope="col">Último erro</th></tr>
                </thead>
                <tbody>
                  {reads.map((r) => (
                    <tr key={r.tribunal}>
                      <td className="text-data">{r.tribunal === "*" ? "Geral" : r.tribunal}</td>
                      <td className="whitespace-nowrap text-data text-ink-2">{dt(r.last_ok_at)}</td>
                      <td className="tabular">{r.lidos_ultima_rodada} / <span className={r.erros_ultima_rodada ? "font-semibold text-danger" : ""}>{r.erros_ultima_rodada}</span></td>
                      <td className="text-small text-ink-2">{r.last_error ? <span title={r.last_error}>{dt(r.last_error_at)} · {r.last_error.slice(0, 80)}</span> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <h2 className="mb-3 text-overline text-ink-2">Rodadas da captura</h2>
      <Table head={["Início", "Fim", "Origem", "OABs", "Novas", "Erros"]}>
        {(runs ?? []).map((r) => {
          const errs = (r.errors ?? []) as { oab?: string; error?: string }[];
          return (
            <tr key={r.id} className="align-top">
              <td className="whitespace-nowrap text-data text-ink-2">{dt(r.started_at)}</td><td className="whitespace-nowrap text-data text-ink-2">{r.finished_at ? dt(r.finished_at) : <span className="badge border-warn/30 bg-warn-50 font-sans text-warn">em andamento / interrompida</span>}</td>
              <td>{r.trigger}</td><td className="text-data">{r.oabs_checked}</td><td className="text-data">{r.new_publications}</td>
              <td className="text-small">{errs.length ? <details><summary className="cursor-pointer font-semibold text-danger">{errs.length}</summary><ul className="mt-1 space-y-0.5">{errs.slice(0, 20).map((e, i) => <li key={i}>{e.oab}: {e.error}</li>)}</ul></details> : "0"}</td>
            </tr>
          );
        })}
      </Table>
      <p className="mt-4 text-caption text-muted">Se aparecer erro 403 em todas as OABs, o DJEN está bloqueando o IP do servidor (fora do Brasil). Confirme que as funções rodam na região gru1 (São Paulo).</p>
    </>
  );
}
