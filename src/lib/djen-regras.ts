/**
 * Regras puras do monitoramento do DJEN (sem servidor, sem banco): polo representado,
 * comparação de nomes, mudança de versão do caderno e dias úteis sem publicação.
 * Testadas em tests/djen-regras.test.ts (node --test).
 */

export type Polo = "ativo" | "passivo" | "terceiro";

type Destinatario = { nome?: string | null; polo?: string | null };
type Advogado = { nome?: string | null; numero_oab?: string | number | null; uf_oab?: string | null };
export type ItemPartes = {
  destinatarios?: Destinatario[] | null;
  destinatarioadvogados?: { advogado?: Advogado | null }[] | null;
};

/** Chave da OAB como o DJEN enxerga: UF + dígitos sem zeros à esquerda. */
export function chaveOabDjen(uf?: string | null, numero?: string | number | null) {
  return `${(uf ?? "").trim().toUpperCase()}:${String(numero ?? "").replace(/\D/g, "").replace(/^0+/, "")}`;
}

/** Polo do DJEN (A, P, T, D ou por extenso) no polo do processo. D (outros) e vazio → null. */
export function poloDeCodigo(p?: string | null): Polo | null {
  const c = (p ?? "").trim().toUpperCase().charAt(0);
  if (c === "A") return "ativo";
  if (c === "P") return "passivo";
  if (c === "T") return "terceiro";
  return null;
}

/** A comunicação cita alguma OAB do escritório entre os advogados intimados? */
export function itemTemOab(it: ItemPartes, chaves: Set<string>) {
  if (!chaves.size) return false;
  return (it.destinatarioadvogados ?? []).some((a) => chaves.has(chaveOabDjen(a?.advogado?.uf_oab, a?.advogado?.numero_oab)));
}

/**
 * Polo que o escritório representa nesta comunicação.
 * O DJEN não liga cada advogado a um destinatário; a regra segura é: uma OAB do escritório está entre os
 * advogados intimados E todos os destinatários com polo conhecido estão no mesmo polo. Polos misturados → null.
 */
export function inferirPoloRepresentado(it: ItemPartes, chavesDoEscritorio: Set<string>): Polo | null {
  if (!itemTemOab(it, chavesDoEscritorio)) return null;
  const polos = new Set<Polo>();
  for (const d of it.destinatarios ?? []) {
    const p = poloDeCodigo(d?.polo);
    if (p) polos.add(p);
  }
  return polos.size === 1 ? [...polos][0] : null;
}

/** Várias comunicações do mesmo processo: só vale se todas as que indicam polo concordam. */
export function consolidarPolo(polos: (Polo | null | undefined)[]): Polo | null {
  const s = new Set(polos.filter((p): p is Polo => !!p));
  return s.size === 1 ? [...s][0] : null;
}

/** Nome comparável: sem acento, maiúsculo, só letras/números, espaços simples. */
export function normalizarNome(s?: string | null) {
  return (s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const nomesIguais = (a?: string | null, b?: string | null) => {
  const x = normalizarNome(a);
  return !!x && x === normalizarNome(b);
};

/** Nome bom para busca exata: pelo menos nome e sobrenome e 8 letras (evita homônimos demais). */
export function nomeBuscavel(nome?: string | null) {
  const n = normalizarNome(nome);
  const partes = n.split(" ").filter((p) => p.length >= 2);
  return partes.length >= 2 && n.replace(/ /g, "").length >= 8;
}

/** O advogado com este nome exato está entre os intimados? */
export function itemCitaAdvogado(it: ItemPartes, nome: string) {
  return (it.destinatarioadvogados ?? []).some((a) => nomesIguais(a?.advogado?.nome, nome));
}

/** A parte com este nome exato está entre os destinatários? Devolve o polo dela (ou "outro"). */
export function itemCitaParte(it: ItemPartes, nome: string): Polo | "outro" | null {
  const d = (it.destinatarios ?? []).find((x) => nomesIguais(x?.nome, nome));
  if (!d) return null;
  return poloDeCodigo(d.polo) ?? "outro";
}

// ---------------------------------------------------------------------
// Caderno (reprocessamento)
// ---------------------------------------------------------------------

export type VersaoCaderno = { versao?: string | number | null; hash?: string | null; status?: string | null; total?: number | null };

const processado = (s?: string | null) => /^processado$/i.test((s ?? "").trim());

/**
 * O caderno mudou desde a última conferência (o tribunal reprocessou o dia)?
 * Só compara cadernos já processados; sem registro anterior não há "mudança" (é a 1ª leitura).
 */
export function cadernoMudou(anterior: VersaoCaderno | null | undefined, atual: VersaoCaderno | null | undefined) {
  if (!anterior || !atual) return false;
  if (!processado(atual.status)) return false;
  if (!processado(anterior.status)) return false;
  const va = anterior.versao != null ? String(anterior.versao) : "";
  const vb = atual.versao != null ? String(atual.versao) : "";
  if (va && vb && va !== vb) return true;
  if (anterior.hash && atual.hash && anterior.hash !== atual.hash) return true;
  return false;
}

// ---------------------------------------------------------------------
// Datas
// ---------------------------------------------------------------------

/** DD/MM/AAAA → AAAA-MM-DD (ou null). */
export function dataBRparaISO(s?: string | null) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((s ?? "").trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

const DIA = 86_400_000;
const isoParaUTC = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const utcParaIso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Dias úteis depois de `de` até `ate` (inclusive), sem sábados, domingos e feriados. */
export function diasUteisEntre(de: string, ate: string, feriados: Set<string> = new Set()) {
  let n = 0;
  for (let t = isoParaUTC(de) + DIA, fim = isoParaUTC(ate); t <= fim; t += DIA) {
    const wd = new Date(t).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (feriados.has(utcParaIso(t))) continue;
    n++;
  }
  return n;
}

/** Tribunal sem publicar há mais de `limite` dias úteis? */
export function tribunalAtrasado(ultimo: string | null | undefined, hoje: string, feriados?: Set<string>, limite = 3) {
  if (!ultimo) return false;
  return diasUteisEntre(ultimo, hoje, feriados) > limite;
}

/** Janela de busca: desde a última conferência − 1 dia, entre `min` e `max` dias atrás. */
export function inicioJanela(ultimaISO: string | null | undefined, hoje: string, min: number, max: number) {
  const h = isoParaUTC(hoje);
  const piso = h - max * DIA;
  const teto = h - min * DIA;
  const base = ultimaISO ? isoParaUTC(ultimaISO.slice(0, 10)) - DIA : piso;
  return utcParaIso(Math.min(teto, Math.max(piso, base)));
}

// ---------------------------------------------------------------------
// Busca por nome: parte x advogado (anti-burla da assinatura por OAB)
// ---------------------------------------------------------------------

/**
 * A pessoa com este nome é PARTE nesta comunicação e NÃO aparece como advogada dela?
 * A busca pelo nome do cliente só aceita esse caso: o nome de um advogado cadastrado como "cliente" não traz
 * as publicações dele como advogado (essas vêm pela OAB, que conta no limite do plano). Quando o mesmo nome
 * aparece como parte e como advogado (advogado em causa própria), também fica de fora.
 */
export function itemSoComoParte(it: ItemPartes, nome: string): boolean {
  return !!itemCitaParte(it, nome) && !itemCitaAdvogado(it, nome);
}

/**
 * OABs (rótulo "UF número") em que este nome aparece como advogado no item, fora das OABs do escritório.
 * Vazio: o nome não é de advogado neste item (ou é de uma OAB que o escritório já tem).
 */
export function oabsDoNomeComoAdvogado(it: ItemPartes, nome: string, chavesDoEscritorio: Set<string> = new Set()): string[] {
  const out: string[] = [];
  for (const a of it.destinatarioadvogados ?? []) {
    const adv = a?.advogado;
    if (!adv || !nomesIguais(adv.nome, nome)) continue;
    const chave = chaveOabDjen(adv.uf_oab, adv.numero_oab);
    if (chavesDoEscritorio.has(chave)) continue;
    const uf = String(adv.uf_oab ?? "").trim().toUpperCase();
    const num = String(adv.numero_oab ?? "").replace(/\D/g, "").replace(/^0+/, "");
    out.push(uf && num ? `${uf} ${num}` : "");
  }
  return out;
}

const CONECTIVOS = new Set(["DA", "DE", "DO", "DAS", "DOS", "E", "D"]);
const tokensNome = (s?: string | null) => normalizarNome(s).split(" ").filter((t) => t.length >= 2 && !CONECTIVOS.has(t));

/**
 * O nome do perfil é uma forma do nome do titular da OAB (conferido no CNA/DJEN)? Mesmo primeiro nome e todos os
 * demais nomes presentes no titular, em qualquer ordem ("Maria Silva" ~ "MARIA DA SILVA SANTOS").
 * Sem titular conferido: false. Impede trocar o nome do perfil pelo de outro advogado para ganhar uma busca por nome
 * sem cadastrar (e pagar) a OAB dele.
 */
export function nomePerfilCompativel(perfil?: string | null, titular?: string | null): boolean {
  const p = tokensNome(perfil);
  const t = tokensNome(titular);
  if (p.length < 2 || !t.length || p[0] !== t[0]) return false;
  const resto = new Set(t);
  return p.every((x) => resto.has(x));
}
