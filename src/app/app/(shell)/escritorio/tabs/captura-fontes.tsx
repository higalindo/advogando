import { Activity, Landmark } from "lucide-react";
import { tribunalFromCNJ } from "@/lib/cnj";
import { haQuanto } from "../lib";
import { quando, type EscCtx } from "./types";

/**
 * Captura › "Saúde por fonte" e "Consulta pública dos tribunais".
 *  - DJEN: por OAB do escritório (última busca, erro da última busca).
 *  - DataJud (andamentos): leitura por tribunal (tabela global tribunal_reads, sem dado de escritório)
 *    cruzada com os processos do escritório (datajud_checked_at / datajud_erro).
 * Sem as migrações (colunas datajud_* ou tribunal_reads), mostra o que houver e explica.
 */

type OabSaude = { uf: string; number: string; active: boolean; last_synced_at: string | null; last_sync_error?: string | null };
type Leitura = { tribunal: string; last_ok_at: string | null; last_error_at: string | null; last_error: string | null; lidos_ultima_rodada: number; erros_ultima_rodada: number; updated_at: string };
type Proc = { numero: string; tribunal: string | null; status?: string | null; datajud_checked_at?: string | null; datajud_erro?: string | null };

type Estado = "ok" | "falhando" | "sem_leitura";
const ESTADO: Record<Estado, { label: string; cls: string }> = {
  ok: { label: "ok", cls: "border-brand/30 bg-brand-50 text-brand-700" },
  falhando: { label: "falhando", cls: "border-danger/30 bg-danger-50 text-danger" },
  sem_leitura: { label: "sem leitura", cls: "border-line text-muted" },
};

const ts = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

function estadoDe(l: Leitura | undefined): Estado {
  if (!l || !l.last_ok_at) return l?.last_error_at ? "falhando" : "sem_leitura";
  const ok = ts(l.last_ok_at), err = ts(l.last_error_at);
  return Number.isFinite(err) && err > ok ? "falhando" : "ok";
}

const ENCERRADOS = new Set(["encerrado", "arquivado", "baixado"]);

export async function CapturaFontes({ ctx, oabs }: { ctx: EscCtx; oabs: OabSaude[] }) {
  const { supabase, office } = ctx;
  const datajudLigado = !!process.env.DATAJUD_API_KEY?.trim();

  // Processos do escritório (para saber de quais tribunais o escritório depende)
  const procs: Proc[] = [];
  let comColunas = true;
  // colunas como string (não literal) para as duas consultas terem o mesmo tipo
  const full: string = "numero, tribunal, status, datajud_checked_at, datajud_erro";
  const basic: string = "numero, tribunal, status";
  const LIMITE = 5000;
  let parcial = false; // chegou ao limite: os números abaixo consideram só os primeiros processos
  for (let from = 0; from < LIMITE; from += 1000) {
    let r = await supabase.from("processes").select(comColunas ? full : basic).eq("office_id", office.id).order("id").range(from, from + 999);
    if (r.error && comColunas && from === 0) {
      comColunas = false;
      r = await supabase.from("processes").select(basic).eq("office_id", office.id).order("id").range(from, from + 999);
    }
    if (r.error) break;
    procs.push(...((r.data ?? []) as unknown as Proc[]));
    if (!r.data || r.data.length < 1000) break;
    if (from + 1000 >= LIMITE) parcial = true;
  }
  const ativos = procs.filter((p) => !p.status || !ENCERRADOS.has(String(p.status)));

  type PorTrib = { tribunal: string; processos: number; lidos: number; comErro: number; ultimaLeitura: string | null };
  const porTrib = new Map<string, PorTrib>();
  for (const p of ativos) {
    const t = (p.tribunal?.trim() || tribunalFromCNJ(p.numero) || "?").toUpperCase();
    const cur = porTrib.get(t) ?? { tribunal: t, processos: 0, lidos: 0, comErro: 0, ultimaLeitura: null };
    cur.processos++;
    if (p.datajud_checked_at) {
      cur.lidos++;
      if (!cur.ultimaLeitura || p.datajud_checked_at > cur.ultimaLeitura) cur.ultimaLeitura = p.datajud_checked_at;
    }
    if (p.datajud_erro) cur.comErro++;
    porTrib.set(t, cur);
  }

  const leiturasRes = await supabase.from("tribunal_reads").select("tribunal, last_ok_at, last_error_at, last_error, lidos_ultima_rodada, erros_ultima_rodada, updated_at")
    .eq("fonte", "datajud").limit(300);
  const semTabela = !!leiturasRes.error;
  const leituras = new Map(((leiturasRes.data ?? []) as Leitura[]).map((l) => [l.tribunal.toUpperCase(), l]));
  const geral = leituras.get("*");
  const geralFalhando = !!geral?.last_error && (!geral.last_ok_at || ts(geral.last_error_at) > ts(geral.last_ok_at));

  const linhas = [...porTrib.values()].sort((a, b) => b.processos - a.processos || a.tribunal.localeCompare(b.tribunal)).map((t) => {
    const l = leituras.get(t.tribunal);
    // Sem registro global do tribunal: decide pelos processos do escritório.
    let estado: Estado = l ? estadoDe(l) : t.lidos > 0 ? (t.comErro >= t.lidos ? "falhando" : "ok") : "sem_leitura";
    if (t.tribunal === "?") estado = "sem_leitura";
    const ultima = [l?.last_ok_at ?? null, t.ultimaLeitura].filter((x): x is string => !!x).sort().pop() ?? null;
    return { ...t, estado, ultima, erro: estado === "falhando" ? (l?.last_error ?? null) : null };
  });
  const cont = { ok: linhas.filter((l) => l.estado === "ok").length, falhando: linhas.filter((l) => l.estado === "falhando").length, sem: linhas.filter((l) => l.estado === "sem_leitura").length };

  // DJEN por OAB
  const ativas = oabs.filter((o) => o.active);
  const djenErro = ativas.filter((o) => o.last_sync_error?.trim());
  const djenUltima = ativas.map((o) => o.last_synced_at).filter((x): x is string => !!x).sort().pop() ?? null;
  const djenEstado: Estado = !ativas.length || !djenUltima ? "sem_leitura" : djenErro.length ? "falhando" : "ok";
  const datajudEstado: Estado = !datajudLigado || !linhas.length ? "sem_leitura" : geralFalhando || cont.falhando > 0 ? "falhando" : cont.ok ? "ok" : "sem_leitura";

  return (
    <div className="space-y-4">
      <section aria-labelledby="h-saude" className="card p-5 text-sm">
        <h2 id="h-saude" className="flex items-center gap-2 text-heading text-ink"><Activity size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Saúde por fonte</h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          <li className="rounded-lg border border-line bg-sunken/40 p-4">
            <p className="flex flex-wrap items-center gap-2"><span className="font-semibold text-ink">DJEN (publicações)</span><span className={`badge ${ESTADO[djenEstado].cls}`}>{ESTADO[djenEstado].label}</span></p>
            <p className="mt-1 text-small text-muted">Busca pelas OABs do escritório.</p>
            <p className="mt-2 text-small">
              {ativas.length ? <><span className="font-mono tabular-nums">{ativas.length}</span> {ativas.length === 1 ? "OAB ativa" : "OABs ativas"} · última busca {djenUltima ? <span className="font-mono tabular-nums">{haQuanto(djenUltima)}</span> : "ainda não feita"}</> : "Nenhuma OAB ativa."}
            </p>
            {djenErro.length > 0 && <p className="mt-1 text-small text-danger">Erro na última busca: {djenErro.map((o) => `OAB/${o.uf} ${o.number}`).join(", ")}.</p>}
          </li>
          <li className="rounded-lg border border-line bg-sunken/40 p-4">
            <p className="flex flex-wrap items-center gap-2"><span className="font-semibold text-ink">DataJud (andamentos)</span><span className={`badge ${ESTADO[datajudEstado].cls}`}>{ESTADO[datajudEstado].label}</span></p>
            <p className="mt-1 text-small text-muted">Consulta pública do CNJ, por processo, uma vez por dia.</p>
            <p className="mt-2 text-small">
              {!datajudLigado ? "Leitura de andamentos desligada no momento."
                : linhas.length ? `${cont.ok} ok · ${cont.falhando} falhando · ${cont.sem} sem leitura (por tribunal)${parcial ? `, considerando os primeiros ${LIMITE.toLocaleString("pt-BR")} processos` : ""}` : "Nenhum processo ativo para consultar."}
            </p>
            {datajudLigado && geralFalhando && <p className="mt-1 text-small text-danger">A consulta pública parou na última rodada{geral?.last_error_at ? ` (${quando(geral.last_error_at)})` : ""}. Tentamos de novo na próxima.</p>}
          </li>
        </ul>
      </section>

      <section aria-labelledby="h-tribunais" className="card p-5 text-sm">
        <h2 id="h-tribunais" className="flex items-center gap-2 text-heading text-ink"><Landmark size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Consulta pública dos tribunais</h2>
        <p className="mt-1 text-small text-muted">Tribunais dos processos ativos do escritório e como está a leitura de andamentos em cada um.</p>
        {parcial && <p role="note" className="mt-1 text-small text-muted">O escritório tem muitos processos: esta tabela considera os primeiros {LIMITE.toLocaleString("pt-BR")}.</p>}
        {!comColunas || semTabela ? (
          <p role="status" className="mt-3 rounded-lg bg-warn-50 p-3 text-small text-ink">A situação por tribunal fica disponível após a atualização do sistema.</p>
        ) : !linhas.length ? (
          <p className="mt-3 text-muted">Nenhum processo ativo ainda. Quando houver, os tribunais aparecem aqui.</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-line">
            <table className="data-table min-w-[520px]">
              <caption className="sr-only">Situação da consulta pública por tribunal</caption>
              <thead>
                <tr>
                  <th scope="col" className="px-3 py-2.5">Tribunal</th>
                  <th scope="col" className="px-3 py-2.5">Situação</th>
                  <th scope="col" className="px-3 py-2.5">Última leitura</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Processos</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l) => (
                  <tr key={l.tribunal}>
                    <th scope="row" className="mono px-3 py-2.5 text-left font-semibold">{l.tribunal === "?" ? "Não identificado" : l.tribunal}</th>
                    <td className="px-3 py-2.5">
                      <span className={`badge ${ESTADO[l.estado].cls}`}>{ESTADO[l.estado].label}</span>
                      {l.erro && <span className="mt-1 block max-w-xs truncate text-small text-danger" title={l.erro}>{l.erro.slice(0, 120)}</span>}
                    </td>
                    <td className="text-data whitespace-nowrap px-3 py-2.5">{l.ultima ? quando(l.ultima) : "—"}</td>
                    <td className="text-data px-3 py-2.5 text-right">{l.processos}{l.comErro ? <span className="text-danger"> · {l.comErro} com erro</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-small text-muted">Falha na consulta pública não afeta as publicações do DJEN: só atrasa os andamentos daquele tribunal.</p>
      </section>
    </div>
  );
}
