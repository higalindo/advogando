import "server-only";
import { tribunalFromCNJ } from "@/lib/cnj";
import { datajudAlias, datajudDisponivel } from "@/lib/datajud";
import { nomeTribunal } from "./tribunais";

/**
 * Captura › "Consulta pública dos tribunais": o que dá para ler dos tribunais dos processos do escritório,
 * sem senha nem certificado (API pública do DataJud). Carrega depois da página (ação carregarConsultaPublica).
 *  - por tribunal: situação (em dia, falhando, sem leitura, não coberto), processos ativos, lidos nos últimos 7 dias;
 *  - "não coberto": tribunal sem índice na API pública (ex.: STF) ou número sem tribunal reconhecível.
 * Leitura global por tribunal: tabela tribunal_reads (fonte "datajud"), sem dado de escritório.
 */

export type EstadoTribunal = "ok" | "falhando" | "sem_leitura" | "nao_coberto";
export type LinhaTribunal = {
  sigla: string; nome: string; estado: EstadoTribunal; processos: number; lidos7d: number; comErro: number;
  ultima: string | null; erro: string | null;
};
export type ConsultaPublica = {
  ligado: boolean; disponivel: boolean; parcial: boolean; limite: number;
  linhas: LinhaTribunal[]; geralFalhando: boolean; geralErroEm: string | null;
  totalProcessos: number; lidosAlgumaVez: number;
};

type Ctx = { supabase: any; office: { id: string } }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Leitura = { tribunal: string; last_ok_at: string | null; last_error_at: string | null; last_error: string | null };
type Proc = { numero: string; tribunal: string | null; status?: string | null; datajud_checked_at?: string | null; datajud_erro?: string | null };

const ENCERRADOS = new Set(["encerrado", "arquivado", "baixado"]);
const ts = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
const LIMITE = 5000;

export async function consultaPublica(ctx: Ctx): Promise<ConsultaPublica> {
  const { supabase, office } = ctx;
  const procs: Proc[] = [];
  let comColunas = true;
  const full: string = "numero, tribunal, status, datajud_checked_at, datajud_erro";
  const basic: string = "numero, tribunal, status";
  let parcial = false;
  for (let from = 0; from < LIMITE; from += 1000) {
    let r = await supabase.from("processes").select(comColunas ? full : basic).eq("office_id", office.id).order("id").range(from, from + 999);
    if (r.error && comColunas && from === 0) {
      comColunas = false;
      r = await supabase.from("processes").select(basic).eq("office_id", office.id).order("id").range(from, from + 999);
    }
    if (r.error) break;
    procs.push(...((r.data ?? []) as Proc[]));
    if (!r.data || r.data.length < 1000) break;
    if (from + 1000 >= LIMITE) parcial = true;
  }
  const ativos = procs.filter((p) => !p.status || !ENCERRADOS.has(String(p.status)));
  const seteDias = Date.now() - 7 * 86_400_000;

  type Acc = { sigla: string; coberto: boolean; processos: number; lidos: number; lidos7d: number; comErro: number; ultima: string | null };
  const porTrib = new Map<string, Acc>();
  for (const p of ativos) {
    const sigla = (p.tribunal?.trim() || tribunalFromCNJ(p.numero) || "?").toUpperCase();
    const cur = porTrib.get(sigla) ?? { sigla, coberto: sigla !== "?" && !!datajudAlias(p.tribunal, p.numero), processos: 0, lidos: 0, lidos7d: 0, comErro: 0, ultima: null };
    cur.processos++;
    if (p.datajud_checked_at) {
      cur.lidos++;
      if (ts(p.datajud_checked_at) >= seteDias) cur.lidos7d++;
      if (!cur.ultima || p.datajud_checked_at > cur.ultima) cur.ultima = p.datajud_checked_at;
    }
    if (p.datajud_erro) cur.comErro++;
    porTrib.set(sigla, cur);
  }

  const leiturasRes = await supabase.from("tribunal_reads").select("tribunal, last_ok_at, last_error_at, last_error").eq("fonte", "datajud").limit(300);
  const leituras = new Map(((leiturasRes.data ?? []) as Leitura[]).map((l) => [l.tribunal.toUpperCase(), l]));
  const geral = leituras.get("*");
  const geralFalhando = !!geral?.last_error && (!geral.last_ok_at || ts(geral.last_error_at) > ts(geral.last_ok_at));

  const linhas: LinhaTribunal[] = [...porTrib.values()].map((t) => {
    const l = leituras.get(t.sigla);
    let estado: EstadoTribunal;
    if (!t.coberto) estado = "nao_coberto";
    else if (l?.last_ok_at || l?.last_error_at) estado = l.last_ok_at && !(ts(l.last_error_at) > ts(l.last_ok_at)) ? "ok" : "falhando";
    else estado = t.lidos > 0 ? (t.comErro >= t.lidos ? "falhando" : "ok") : "sem_leitura";
    const ultima = [l?.last_ok_at ?? null, t.ultima].filter((x): x is string => !!x).sort().pop() ?? null;
    return {
      sigla: t.sigla, nome: t.sigla === "?" ? "Número sem tribunal reconhecível" : nomeTribunal(t.sigla),
      estado, processos: t.processos, lidos7d: t.lidos7d, comErro: t.comErro, ultima,
      erro: estado === "falhando" ? (l?.last_error ?? null) : null,
    };
  }).sort((a, b) => b.processos - a.processos || a.sigla.localeCompare(b.sigla));

  return {
    ligado: datajudDisponivel(), disponivel: comColunas && !leiturasRes.error, parcial, limite: LIMITE,
    linhas, geralFalhando, geralErroEm: geral?.last_error_at ?? null,
    totalProcessos: ativos.length, lidosAlgumaVez: ativos.filter((p) => !!p.datajud_checked_at).length,
  };
}
