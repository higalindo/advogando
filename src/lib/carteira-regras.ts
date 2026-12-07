/**
 * Regras puras de "Trazer a carteira pela OAB" (sem servidor, sem banco):
 *  - janelas de consulta ao DJEN nos últimos 90 dias e o que fazer depois de cada página (seguir, dividir, parar);
 *  - agregação das comunicações por número de processo (tribunal, classe, órgão, partes, polo, última publicação);
 *  - mescla com o que já foi gravado (o job é retomável: a mesma página pode ser lida de novo);
 *  - quando uma lista nova pode ser montada (custo controlado por OAB).
 * Testadas em tests/carteira-oab.test.ts. O job em si está em src/lib/carteira-oab.ts.
 */
import { isValidCNJ, maskCNJ, tribunalFromCNJ } from "@/lib/cnj";
import { chaveOabDjen, consolidarPolo, inferirPoloRepresentado, normalizarNome, poloDeCodigo, type Polo } from "@/lib/djen-regras";

/** Dias para trás. */
export const CARTEIRA_DIAS = 90;
/** Cada consulta cobre no máximo esse período (OAB com muito volume divide mais). */
export const CARTEIRA_TRECHO_DIAS = 15;
/** Página do DJEN. */
export const CARTEIRA_PAGINA = 100;
/** Teto do DJEN por consulta. */
export const CARTEIRA_MAX_RESULTADOS = 10_000;
/** Mais que isso numa consulta: divide o período ao meio (até 1 dia). */
export const CARTEIRA_DIVIDIR_ACIMA_DE = 1_000;
/** Teto de chamadas ao DJEN por lista (≈ 6 min no ritmo de 20 por minuto; até 12.000 comunicações). */
export const CARTEIRA_TETO_DJEN = 120;
/** Teto de consultas ao DataJud por lista (uma por processo encontrado). */
export const CARTEIRA_TETO_DATAJUD = 300;
/** Intervalo mínimo entre duas listas da mesma OAB. */
export const CARTEIRA_INTERVALO_H = 24;
/** Falhas seguidas antes de a lista parar com erro. */
export const CARTEIRA_MAX_TENTATIVAS = 5;
/** Comunicações guardadas por processo (para não contar a mesma duas vezes ao retomar). */
export const CARTEIRA_HASHES_MAX = 300;
/** Partes guardadas por processo. */
export const CARTEIRA_PARTES_MAX = 20;

export type Trecho = { a: string; b: string; p: number };

const DIA = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dataUTC = (s: string) => Date.parse(`${s}T00:00:00Z`);
const isoUTC = (t: number) => new Date(t).toISOString().slice(0, 10);
export const somarDias = (s: string, n: number) => isoUTC(dataUTC(s) + n * DIA);
const diasEntre = (a: string, b: string) => Math.round((dataUTC(b) - dataUTC(a)) / DIA);

/** Trechos de até 15 dias cobrindo de `hoje − (dias − 1)` até hoje, do mais novo para o mais antigo. */
export function janelasCarteira(hoje: string, dias = CARTEIRA_DIAS, passo = CARTEIRA_TRECHO_DIAS): Trecho[] {
  if (!ISO.test(hoje)) throw new Error("Data inválida.");
  const inicio = somarDias(hoje, -(Math.max(1, dias) - 1));
  const out: Trecho[] = [];
  for (let b = hoje; b >= inicio; b = somarDias(b, -passo)) {
    const a = somarDias(b, -(passo - 1));
    out.push({ a: a < inicio ? inicio : a, b, p: 1 });
  }
  return out;
}

/** Divide o trecho ao meio. Trecho de 1 dia não divide (null). */
export function dividirTrecho(t: Trecho): [Trecho, Trecho] | null {
  const n = diasEntre(t.a, t.b);
  if (n < 1) return null;
  const meio = somarDias(t.a, Math.floor(n / 2));
  return [{ a: somarDias(meio, 1), b: t.b, p: 1 }, { a: t.a, b: meio, p: 1 }]; // mais novo primeiro
}

export type PassoTrecho =
  | { acao: "dividir"; trechos: [Trecho, Trecho] }
  | { acao: "gravar"; proximo: Trecho | null };

/**
 * Depois de ler a página `t.p` do trecho: dividir (primeira página com volume grande e mais de 1 dia),
 * ou gravar os itens e seguir para a próxima página (null = trecho acabou).
 */
export function passoDoTrecho(t: Trecho, r: { count: number; lidos: number }): PassoTrecho {
  if (t.p === 1 && r.count > CARTEIRA_DIVIDIR_ACIMA_DE) {
    const d = dividirTrecho(t);
    if (d) return { acao: "dividir", trechos: d };
  }
  const alvo = Math.min(r.count, CARTEIRA_MAX_RESULTADOS);
  const acabou = r.lidos < CARTEIRA_PAGINA || t.p * CARTEIRA_PAGINA >= alvo;
  return { acao: "gravar", proximo: acabou ? null : { ...t, p: t.p + 1 } };
}

// ---------------------------------------------------------------------
// Agregação por processo
// ---------------------------------------------------------------------

export type ParteCarteira = { nome: string; polo: Polo | "outro" };

export type Candidato = {
  numero: string;
  numero_mask: string;
  tribunal: string | null;
  classe: string | null;
  orgao: string | null;
  partes: ParteCarteira[];
  /** Polos que o escritório representou nas comunicações (só os inequívocos). */
  polos: Polo[];
  ultima_pub: string | null;
  primeira_pub: string | null;
  hashes: string[];
};

export type ItemDjenCarteira = {
  hash?: string | null;
  id?: number | string | null;
  data_disponibilizacao?: string | null;
  siglaTribunal?: string | null;
  nomeClasse?: string | null;
  nomeOrgao?: string | null;
  numero_processo?: string | null;
  numeroprocessocommascara?: string | null;
  destinatarios?: { nome?: string | null; polo?: string | null }[] | null;
  destinatarioadvogados?: { advogado?: { nome?: string | null; numero_oab?: string | number | null; uf_oab?: string | null } | null }[] | null;
};

const limpa = (s?: string | null, max = 200) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
const maxData = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
const minData = (a: string | null, b: string | null) => (!a ? b : !b ? a : a < b ? a : b);

function juntarPartes(a: ParteCarteira[], b: ParteCarteira[]) {
  const vistos = new Set<string>();
  const out: ParteCarteira[] = [];
  for (const p of [...a, ...b]) {
    const k = `${p.polo}|${normalizarNome(p.nome)}`;
    if (!p.nome || vistos.has(k)) continue;
    vistos.add(k);
    out.push(p);
    if (out.length >= CARTEIRA_PARTES_MAX) break;
  }
  return out;
}

/**
 * Agrupa as comunicações por processo. Ignora itens sem número CNJ válido. `uf`/`numeroOab`: a OAB da
 * lista, para saber o polo que o escritório representa (mesma regra da captura).
 */
export function agregarComunicacoes(itens: ItemDjenCarteira[], uf: string, numeroOab: string): Map<string, Candidato> {
  const chaves = new Set([chaveOabDjen(uf, numeroOab)]);
  const out = new Map<string, Candidato>();
  for (const it of itens) {
    const numero = String(it.numero_processo ?? "").replace(/\D/g, "");
    if (!isValidCNJ(numero)) continue;
    const data = /^\d{4}-\d{2}-\d{2}/.test(String(it.data_disponibilizacao ?? "")) ? String(it.data_disponibilizacao).slice(0, 10) : null;
    const hash = limpa(it.hash ?? (it.id != null ? String(it.id) : null), 128);
    const partes: ParteCarteira[] = [];
    for (const d of it.destinatarios ?? []) {
      const nome = limpa(d?.nome);
      if (nome && nome.length >= 2) partes.push({ nome, polo: poloDeCodigo(d?.polo) ?? "outro" });
    }
    const polo = inferirPoloRepresentado(it, chaves);
    const novo: Candidato = {
      numero,
      numero_mask: maskCNJ(numero),
      tribunal: limpa(it.siglaTribunal, 20)?.toUpperCase() ?? tribunalFromCNJ(numero),
      classe: limpa(it.nomeClasse),
      orgao: limpa(it.nomeOrgao),
      partes,
      polos: polo ? [polo] : [],
      ultima_pub: data,
      primeira_pub: data,
      hashes: hash ? [hash] : [],
    };
    const atual = out.get(numero);
    out.set(numero, atual ? mesclarCandidato(atual, novo) : mesclarCandidato(novo, null));
  }
  return out;
}

/**
 * Junta o que já estava gravado (`a`) com o que chegou (`b`). Idempotente: ler a mesma página de novo não
 * muda nada (hashes sem repetição). Classe e órgão: o que vier da publicação mais recente.
 */
export function mesclarCandidato(a: Candidato, b: Candidato | null): Candidato {
  if (!b) return { ...a, partes: juntarPartes(a.partes, []), polos: [...new Set(a.polos)], hashes: [...new Set(a.hashes)].slice(0, CARTEIRA_HASHES_MAX) };
  const bMaisNovo = !!b.ultima_pub && (!a.ultima_pub || b.ultima_pub >= a.ultima_pub);
  return {
    numero: a.numero,
    numero_mask: a.numero_mask || b.numero_mask,
    tribunal: a.tribunal ?? b.tribunal,
    classe: (bMaisNovo ? b.classe ?? a.classe : a.classe ?? b.classe),
    orgao: (bMaisNovo ? b.orgao ?? a.orgao : a.orgao ?? b.orgao),
    partes: juntarPartes(bMaisNovo ? b.partes : a.partes, bMaisNovo ? a.partes : b.partes),
    polos: [...new Set([...a.polos, ...b.polos])],
    ultima_pub: maxData(a.ultima_pub, b.ultima_pub),
    primeira_pub: minData(a.primeira_pub, b.primeira_pub),
    hashes: [...new Set([...a.hashes, ...b.hashes])].slice(0, CARTEIRA_HASHES_MAX),
  };
}

/** Polo do escritório no processo: só quando todas as comunicações que indicam polo concordam. */
export const poloDoCandidato = (c: Pick<Candidato, "polos">): Polo | null => consolidarPolo(c.polos);

/** Resumo das partes para a lista ("Fulano × Beltrano e mais 2"). */
export function resumoPartes(partes: ParteCarteira[], max = 2): string {
  if (!partes.length) return "";
  const ativo = partes.filter((p) => p.polo === "ativo").map((p) => p.nome);
  const passivo = partes.filter((p) => p.polo === "passivo").map((p) => p.nome);
  if (ativo.length && passivo.length) {
    const ext = (l: string[]) => (l.length > 1 ? `${l[0]} e mais ${l.length - 1}` : l[0]);
    return `${ext(ativo)} × ${ext(passivo)}`;
  }
  const nomes = partes.map((p) => p.nome);
  return nomes.length > max ? `${nomes.slice(0, max).join(", ")} e mais ${nomes.length - max}` : nomes.join(", ");
}

// ---------------------------------------------------------------------
// Quando montar uma lista nova
// ---------------------------------------------------------------------

export type JobResumo = { id: string; status: string; created_at: string };

/**
 * Pode montar uma lista nova desta OAB agora? Uma por vez por OAB e, depois de pronta, só depois de 24 h
 * (a lista pronta continua lá para importar). Listas com erro ou canceladas não seguram a próxima.
 */
export function novaListaPermitida(jobs: JobResumo[], agora = Date.now()):
  | { ok: true }
  | { ok: false; motivo: string; jobId: string } {
  const emAndamento = jobs.find((j) => j.status === "montando");
  if (emAndamento) return { ok: false, jobId: emAndamento.id, motivo: "A lista desta OAB já está sendo montada." };
  const recentes = jobs
    .filter((j) => j.status === "pronta" || j.status === "concluida")
    .filter((j) => agora - Date.parse(j.created_at) < CARTEIRA_INTERVALO_H * 3_600_000)
    .sort((x, y) => y.created_at.localeCompare(x.created_at));
  if (recentes[0]) return { ok: false, jobId: recentes[0].id, motivo: "Já montamos a lista desta OAB nas últimas 24 horas. Use a lista pronta." };
  return { ok: true };
}

/**
 * Progresso aproximado (0 a 100): até 88% pela fração de dias do período que ainda falta ler no DJEN
 * (trechos divididos contam pelos dias), 90% enquanto completa pelo DataJud, 100% fora de "montando".
 */
export function progressoCarteira(j: { fase: string; status: string; fila: unknown; dias?: number | null }): number {
  if (j.status !== "montando") return 100;
  if (j.fase === "datajud") return 90;
  const diasTotal = Math.max(1, Number(j.dias) || CARTEIRA_DIAS);
  const fila = Array.isArray(j.fila) ? (j.fila as Trecho[]) : [];
  const diasFalta = fila.reduce((s, t) => s + (ISO.test(t?.a) && ISO.test(t?.b) ? diasEntre(t.a, t.b) + 1 : 0), 0);
  return Math.max(2, Math.min(88, Math.round((1 - Math.min(diasFalta, diasTotal) / diasTotal) * 88)));
}
