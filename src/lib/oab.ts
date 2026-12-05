import "server-only";
import { fetchDjenPage, validarOabFormato } from "@/lib/djen";
import { fromISO, toISO } from "@/lib/prazos";
import { hojeBR } from "@/lib/sync";
import { canonicalEmail, sha256 } from "@/lib/security";

export type OabCheck = {
  ok: boolean;              // formato válido e não reprovado
  verified: boolean;        // confirmamos que a inscrição existe
  holderName: string | null;
  source: "infosimples" | "djen" | "formato" | null;
  message: string;
  /** UF normalizada (maiúscula). Ausente quando o formato é inválido. */
  uf?: string;
  /** Só os dígitos da inscrição, sem zeros à esquerda (é o que o DJEN pesquisa). */
  numero?: string;
  /** Aviso não bloqueante (ex.: inscrição com letra de suplementar/estagiário). */
  aviso?: string;
};

/** Número de OAB comparável: só dígitos, sem zeros à esquerda. */
const soDigitos = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "").replace(/^0+/, "");

/** Chave canônica da OAB: `oab:UF:número sem zeros à esquerda` (UF maiúscula). */
export function oabKey(uf: string, numero: string) {
  return `oab:${uf.trim().toUpperCase()}:${soDigitos(numero)}`;
}

/**
 * Chaves anti-abuso do teste grátis (tabela trial_registry).
 *  - `claim`: chaves canônicas gravadas quando o teste é concedido (e-mail canônico, OAB sem zeros, CPF/CNPJ se houver).
 *  - `check`: `claim` + variantes antigas (e-mail só em minúsculas; OAB gravada com zeros à esquerda),
 *    para que registros anteriores à normalização continuem barrando um segundo teste.
 */
export function trialKeys(input: { email: string; uf: string; numero: string; documento?: string | null }) {
  const uf = input.uf.trim().toUpperCase();
  const num = soDigitos(input.numero);
  const claim = [`email:${sha256(canonicalEmail(input.email))}`];
  if (num) claim.push(`oab:${uf}:${num}`);
  const doc = String(input.documento ?? "").replace(/\D/g, "");
  if (doc.length === 11 || doc.length === 14) claim.push(`doc:${sha256(doc)}`);
  const variants = [`email:${sha256(input.email.trim().toLowerCase())}`];
  if (num) for (let len = num.length + 1; len <= 10; len++) variants.push(`oab:${uf}:${num.padStart(len, "0")}`);
  return { claim: [...new Set(claim)], check: [...new Set([...claim, ...variants])] };
}

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

/** Nomes "batem" se o primeiro e o último nome coincidem. */
export function namesMatch(a: string, b: string) {
  const x = norm(a).split(" "), y = norm(b).split(" ");
  return x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
}

/**
 * Validação da OAB em camadas:
 * 1) Formato (validarOabFormato do djen.ts: UF válida, 1 a 6 dígitos; letra de suplementar/estagiário vira aviso).
 * 2) Infosimples (consulta ao CNA da OAB, pago por consulta) — se INFOSIMPLES_TOKEN estiver definido.
 *    O CNA oficial (cna.oab.org.br) não tem API pública e usa reCAPTCHA, por isso usamos um provedor.
 * 3) DJEN: se houver comunicação com essa OAB no último ano, o próprio DJEN devolve o nome do titular.
 * Se nada confirmar, a OAB fica "pendente": o teste começa normalmente e o admin vê a pendência.
 */
export async function validarOab(uf: string, numero: string, nomeInformado?: string): Promise<OabCheck> {
  const f = validarOabFormato(uf, numero);
  if (!f.ok) return { ok: false, verified: false, holderName: null, source: null, message: f.error };
  uf = f.uf;
  const digits = f.numero;
  const extra = { uf, numero: digits, ...(f.aviso ? { aviso: f.aviso } : {}) };

  // 2) Infosimples
  const token = process.env.INFOSIMPLES_TOKEN;
  if (token) {
    try {
      const body = new URLSearchParams({ token, inscricao: digits, uf, timeout: "60" });
      const r = await fetch("https://api.infosimples.com/api/v2/consultas/oab/cna", {
        method: "POST", body, signal: AbortSignal.timeout(65_000),
      });
      const j = await r.json();
      if (j.code === 200 && Array.isArray(j.data) && j.data.length) {
        const holder: string | null = j.data[0].nome ?? j.data[0].nome_advogado ?? null;
        const situacao: string = (j.data[0].situacao ?? "").toString().toUpperCase();
        if (situacao && /CANCEL|FALECID|EXCLU/.test(situacao)) {
          return { ok: false, verified: true, holderName: holder, source: "infosimples", message: `Inscrição com situação: ${situacao}.`, ...extra };
        }
        if (nomeInformado && holder && !namesMatch(holder, nomeInformado)) {
          return { ok: false, verified: true, holderName: holder, source: "infosimples", message: "Essa OAB está em nome de outra pessoa. Confira o número e a UF.", ...extra };
        }
        return { ok: true, verified: true, holderName: holder, source: "infosimples", message: "OAB confirmada no Cadastro Nacional.", ...extra };
      }
      if (j.code === 612) {
        return { ok: false, verified: true, holderName: null, source: "infosimples", message: "Não encontramos essa inscrição no Cadastro Nacional da OAB.", ...extra };
      }
    } catch { /* cai para o próximo método */ }
  }

  // 3) DJEN (último ano, datas no fuso de Brasília)
  try {
    const fim = hojeBR();
    const ini = toISO(new Date(fromISO(fim).getTime() - 365 * 86_400_000));
    const { items } = await fetchDjenPage({ numeroOab: digits, ufOab: uf, dataInicio: ini, dataFim: fim, itensPorPagina: 5 });
    for (const it of items) {
      const adv = it.destinatarioadvogados?.find(
        (a) => soDigitos(a.advogado.numero_oab) === digits && a.advogado.uf_oab?.toUpperCase() === uf,
      );
      if (adv) {
        const holder = adv.advogado.nome;
        if (nomeInformado && !namesMatch(holder, nomeInformado)) {
          return { ok: false, verified: true, holderName: holder, source: "djen", message: "Essa OAB aparece no DJEN em nome de outra pessoa. Confira o número e a UF.", ...extra };
        }
        return { ok: true, verified: true, holderName: holder, source: "djen", message: "OAB confirmada pelas publicações do DJEN.", ...extra };
      }
    }
  } catch { /* DJEN fora do ar: segue como pendente */ }

  return { ok: true, verified: false, holderName: null, source: "formato", message: "Formato válido. Vamos confirmar a inscrição em instantes.", ...extra };
}