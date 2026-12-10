import "server-only";
import { tribunalFromCNJ } from "@/lib/cnj";
import { assuntosDatajud, type StatusDatajud } from "@/lib/datajud-regras";

/**
 * Cliente da API Pública do DataJud (CNJ) — metadados e andamentos (movimentos) de processos.
 * Docs: https://datajud-wiki.cnj.jus.br/api-publica/
 *  - POST https://api-publica.datajud.cnj.jus.br/api_publica_<tribunal>/_search (Elasticsearch)
 *  - Header: Authorization: APIKey <chave pública divulgada pelo CNJ> (env DATAJUD_API_KEY)
 *  - Um documento por processo e grau; os movimentos vêm em `movimentos[]`.
 * Nunca lança: devolve { ok:false, error } em falha. Sem chave, devolve semChave:true.
 */
const BASE = "https://api-publica.datajud.cnj.jus.br";

export type DatajudComplemento = { codigo?: number; valor?: number; nome?: string; descricao?: string };

export type DatajudMovimento = {
  codigo?: number;
  nome?: string;
  dataHora?: string;
  complementosTabelados?: DatajudComplemento[];
  orgaoJulgador?: { codigoOrgao?: number; nomeOrgao?: string; codigo?: number; nome?: string };
};

export type DatajudProcesso = {
  numeroProcesso: string;
  tribunal?: string;
  grau?: string;
  sistema?: { codigo?: number; nome?: string };
  formato?: { codigo?: number; nome?: string };
  classe?: { codigo?: number; nome?: string };
  orgaoJulgador?: { codigo?: number; nome?: string; codigoMunicipioIBGE?: number };
  assuntos?: unknown[];
  dataAjuizamento?: string;
  dataHoraUltimaAtualizacao?: string;
  movimentos?: DatajudMovimento[];
};

export type DatajudResultado =
  | { ok: true; alias: string; processos: DatajudProcesso[] }
  | { ok: false; error: string; status?: number; semChave?: boolean; parar?: boolean };

export type AndamentoNormalizado = {
  chave: string;
  codigo: number | null;
  nome: string;
  descricao: string;
  data_hora: string; // ISO
  grau: string | null;
  orgao: string | null;
  complementos: DatajudComplemento[];
};

export const datajudDisponivel = () => !!process.env.DATAJUD_API_KEY?.trim();

/** Índices existentes na API pública (STF e CNJ não estão). */
const ALIAS_RE = /^(tj(ac|al|am|ap|ba|ce|df|dft|es|go|ma|mg|ms|mt|pa|pb|pe|pi|pr|rj|rn|ro|rr|rs|sc|se|sp|to)|trf[1-6]|trt([1-9]|1\d|2[0-4])|tre-(ac|al|am|ap|ba|ce|dft|es|go|ma|mg|ms|mt|pa|pb|pe|pi|pr|rj|rn|ro|rr|rs|sc|se|sp|to)|tst|tse|stj|stm|tjm(mg|rs|sp))$/;

/** Alias do índice do tribunal (ex.: TJSP → tjsp, TRE-SP → tre-sp, TJDFT → tjdft, TRE-DF → tre-dft). Null se não houver. */
export function datajudAlias(tribunal?: string | null, numero?: string | null): string | null {
  const norm = (s?: string | null) => {
    const t = (s ?? "").trim().toLowerCase().replace(/\s+/g, "");
    // No DataJud o Distrito Federal usa "dft": tjdft e tre-dft (lista oficial em datajud-wiki.cnj.jus.br/api-publica/endpoints).
    const a = t === "tjdf" ? "tjdft" : t === "tre-df" ? "tre-dft" : t;
    return ALIAS_RE.test(a) ? a : null;
  };
  // Sigla gravada primeiro; se não servir, a deduzida do número CNJ (J.TR)
  return norm(tribunal) ?? norm(tribunalFromCNJ(numero));
}

/**
 * Converte datas do DataJud em ISO. Aceita "2023-05-10T14:23:11.000Z", "2023-05-10T14:23:11",
 * "2023-05-10" e "20230510142311". Sem fuso, considera horário de Brasília.
 */
export function datajudData(s?: string | null): string | null {
  if (!s) return null;
  const t = String(s).trim();
  const compacto = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/.exec(t);
  if (compacto) {
    const [, y, m, d, hh = "00", mi = "00", ss = "00"] = compacto;
    const ms = Date.parse(`${y}-${m}-${d}T${hh}:${mi}:${ss}-03:00`);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  const temFuso = /([zZ]|[+-]\d{2}:?\d{2})$/.test(t);
  const base = /^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T12:00:00` : t.replace(" ", "T");
  const ms = Date.parse(temFuso ? base : `${base}-03:00`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Busca o processo (todos os graus) no índice do tribunal. */
export async function buscarProcessoDatajud(
  numero: string,
  tribunal?: string | null,
  opts?: { timeoutMs?: number },
): Promise<DatajudResultado> {
  // Aceita a chave colada como "APIKey xxx", "Authorization: APIKey xxx" ou entre aspas
  const key = process.env.DATAJUD_API_KEY?.trim()
    .replace(/^["']|["']$/g, "").replace(/^authorization:\s*/i, "").replace(/^apikey\s+/i, "").trim();
  if (!key) return { ok: false, error: "DataJud não configurado (DATAJUD_API_KEY).", semChave: true, parar: true };
  const digits = String(numero ?? "").replace(/\D/g, "");
  if (digits.length !== 20) return { ok: false, error: "Número do processo inválido." };
  const alias = datajudAlias(tribunal, digits);
  if (!alias) return { ok: false, error: "Tribunal sem índice na API pública do DataJud." };

  const body = JSON.stringify({ size: 10, query: { match: { numeroProcesso: digits } } });
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    let res: Response;
    try {
      res = await fetch(`${BASE}/api_publica_${alias}/_search`, {
        method: "POST",
        headers: {
          Authorization: `APIKey ${key}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "Advogando/1.0 (+acompanhamento de processos)",
        },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(opts?.timeoutMs ?? 20_000),
      });
    } catch (e) {
      if (tentativa < 2) { await sleep(1500 * (tentativa + 1)); continue; }
      return { ok: false, error: `DataJud indisponível: ${(e as Error).message.slice(0, 120)}` };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: res.status, parar: true, error: `DataJud recusou a chave (DATAJUD_API_KEY, HTTP ${res.status}${(await res.text().catch(() => "")).slice(0, 80).replace(/\s+/g, " ").replace(/^/, ": ")}). O CNJ pode ter trocado a chave pública.` };
    }
    if (res.status === 429) return { ok: false, status: 429, parar: true, error: "DataJud pediu uma pausa (limite de requisições)." };
    if (res.status >= 500 && tentativa < 2) { await sleep(2000 * (tentativa + 1)); continue; }
    if (res.status === 404) return { ok: false, status: 404, error: `Índice api_publica_${alias} não encontrado no DataJud.` };
    if (!res.ok) return { ok: false, status: res.status, error: `DataJud ${res.status}.` };
    try {
      const json = (await res.json()) as { hits?: { hits?: { _source?: DatajudProcesso }[] } };
      const processos = (json.hits?.hits ?? []).map((h) => h._source).filter((p): p is DatajudProcesso => !!p);
      return { ok: true, alias, processos };
    } catch {
      return { ok: false, error: "Resposta do DataJud inválida." };
    }
  }
  return { ok: false, error: "DataJud indisponível." };
}

const limpa = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

/** Junta e normaliza os movimentos de todos os graus, sem repetição, do mais novo para o mais antigo. */
export function normalizarAndamentos(processos: DatajudProcesso[]): AndamentoNormalizado[] {
  const out = new Map<string, AndamentoNormalizado>();
  for (const p of processos) {
    const grau = p.grau ? limpa(p.grau) : null;
    for (const m of p.movimentos ?? []) {
      const data = datajudData(m.dataHora);
      const nome = limpa(m.nome) || (m.codigo != null ? `Movimento ${m.codigo}` : "");
      if (!data || !nome) continue;
      const comps = (m.complementosTabelados ?? []).filter((c) => c && (c.nome || c.descricao));
      const extras = comps
        .map((c) => limpa(c.nome ?? c.descricao))
        .filter((x) => x && x.toLowerCase() !== nome.toLowerCase());
      const descricao = extras.length ? `${nome} (${[...new Set(extras)].join("; ")})` : nome;
      const chave = `${grau ?? "-"}|${m.codigo ?? "-"}|${data}|${nome}`.slice(0, 400);
      if (!out.has(chave)) {
        out.set(chave, {
          chave,
          codigo: Number.isFinite(Number(m.codigo)) && m.codigo != null ? Number(m.codigo) : null,
          nome: nome.slice(0, 300),
          descricao: descricao.slice(0, 600),
          data_hora: data,
          grau,
          orgao: limpa(m.orgaoJulgador?.nomeOrgao ?? m.orgaoJulgador?.nome) || null,
          complementos: comps.slice(0, 20),
        });
      }
    }
  }
  return [...out.values()].sort((a, b) => (a.data_hora < b.data_hora ? 1 : a.data_hora > b.data_hora ? -1 : 0));
}

/** Dados do processo para completar campos vazios (nunca sobrescrever o que o advogado editou). */
export function resumoDatajud(processos: DatajudProcesso[]) {
  const ordenados = [...processos].sort((a, b) =>
    (datajudData(b.dataHoraUltimaAtualizacao) ?? "").localeCompare(datajudData(a.dataHoraUltimaAtualizacao) ?? ""));
  const atual = ordenados[0];
  return {
    classe: limpa(atual?.classe?.nome) || null,
    orgao: limpa(atual?.orgaoJulgador?.nome) || null,
    tribunal: limpa(atual?.tribunal) || null,
    assunto: assuntosDatajud(atual?.assuntos, 1)[0] ?? null,
    atualizadoEm: datajudData(atual?.dataHoraUltimaAtualizacao),
  };
}

/**
 * Situação da consulta (ver src/lib/datajud-regras.ts): achou com movimentos, achou vazio, não achou,
 * tribunal sem índice ou fonte indisponível (erro, tempo esgotado, chave recusada, pausa pedida).
 */
export function statusDoResultado(r: DatajudResultado): StatusDatajud {
  if (r.ok) {
    if (!r.processos.length) return "nao_encontrado";
    return r.processos.some((p) => (p.movimentos ?? []).length > 0) ? "ok" : "vazio";
  }
  if (r.semChave) return "fonte_indisponivel";
  if (/sem índice|Número do processo inválido/i.test(r.error) || (r.status === 404 && /Índice/i.test(r.error))) return "sem_indice";
  return "fonte_indisponivel";
}
