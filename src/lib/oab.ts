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

/**
 * Chaves anti-abuso do teste grátis (tabela trial_registry).
 *  - `claim`: chaves canônicas gravadas quando o teste é concedido (e-mail canônico e CPF/CNPJ se houver).
 *    O cartão tem chave própria (pagarme.ts), gravada no /api/checkout.
 *  - `check`: `claim` + a variante antiga do e-mail (só em minúsculas), para que registros anteriores à
 *    normalização continuem barrando um segundo teste.
 * A OAB NÃO entra: a mesma inscrição pode estar em mais de um escritório (ex.: o advogado testa sozinho e depois
 * o escritório assina um plano maior com todas as OABs, ou a secretaria cadastra a OAB do advogado).
 * Chaves "oab:" antigas que ainda existam na tabela deixam de ser consultadas.
 */
export function trialKeys(input: { email: string; documento?: string | null }) {
  const claim = [`email:${sha256(canonicalEmail(input.email))}`];
  const doc = String(input.documento ?? "").replace(/\D/g, "");
  if (doc.length === 11 || doc.length === 14) claim.push(`doc:${sha256(doc)}`);
  const variants = [`email:${sha256(input.email.trim().toLowerCase())}`];
  return { claim: [...new Set(claim)], check: [...new Set([...claim, ...variants])] };
}

/**
 * Validação da OAB em camadas:
 * 1) Formato (validarOabFormato do djen.ts: UF válida, 1 a 6 dígitos; letra de suplementar/estagiário vira aviso).
 * 2) Infosimples (consulta ao CNA da OAB, pago por consulta) — se INFOSIMPLES_TOKEN estiver definido.
 *    O CNA oficial (cna.oab.org.br) não tem API pública e usa reCAPTCHA, por isso usamos um provedor.
 * 3) DJEN: se houver comunicação com essa OAB no último ano, o próprio DJEN devolve o nome do titular.
 * Se nada confirmar, a OAB fica "pendente": o teste começa normalmente e o admin vê a pendência.
 * Não exige que o titular seja quem está cadastrando (secretaria e equipe incluem OABs dos advogados):
 * devolve o nome do titular para a pessoa conferir na tela que é a inscrição certa.
 */
export async function validarOab(uf: string, numero: string): Promise<OabCheck> {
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
        return { ok: true, verified: true, holderName: holder, source: "djen", message: "OAB confirmada pelas publicações do DJEN.", ...extra };
      }
    }
  } catch { /* DJEN fora do ar: segue como pendente */ }

  return { ok: true, verified: false, holderName: null, source: "formato", message: "Formato válido. Vamos confirmar a inscrição em instantes.", ...extra };
}