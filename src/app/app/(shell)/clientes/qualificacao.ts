/**
 * Cliente: pessoa física ou jurídica, campos de qualificação e o parágrafo de qualificação para petição.
 * Sem dependências de servidor (usado na tela, nas ações e na exportação).
 * Colunas: migração 20261208000500_1_processos_clientes.sql.
 */
import { formatDoc, maskCEP, maskCPF, onlyDigits } from "@/lib/doc";

export type TipoPessoa = "pf" | "pj";

export const ESTADOS_CIVIS: [string, string][] = [
  ["solteiro", "Solteiro(a)"],
  ["casado", "Casado(a)"],
  ["uniao_estavel", "Em união estável"],
  ["divorciado", "Divorciado(a)"],
  ["separado", "Separado(a) judicialmente"],
  ["viuvo", "Viúvo(a)"],
];
export const estadoCivilLabel = (k?: string | null) => ESTADOS_CIVIS.find(([v]) => v === k)?.[1] ?? (k || null);

export const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SE", "SP", "TO"] as const;

/** Colunas de qualificação (todas opcionais, texto). */
export const CAMPOS_QUALIFICACAO = [
  "tipo_pessoa", "rg", "estado_civil", "profissao", "nacionalidade",
  "cep", "logradouro", "endereco_numero", "complemento", "bairro", "cidade", "uf",
  "razao_social", "nome_fantasia", "representante_nome", "representante_cpf", "representante_cargo",
] as const;
export type CampoQualificacao = (typeof CAMPOS_QUALIFICACAO)[number];
export type Qualificacao = Partial<Record<CampoQualificacao, string | null>>;

export type ClienteQualificavel = Qualificacao & {
  name: string; document?: string | null; email?: string | null; phone?: string | null;
};

/** Tipo efetivo: o gravado ou, sem ele, pelo documento (14 caracteres = PJ). */
export function tipoDe(c: { tipo_pessoa?: string | null; document?: string | null }): TipoPessoa {
  if (c.tipo_pessoa === "pf" || c.tipo_pessoa === "pj") return c.tipo_pessoa;
  return String(c.document ?? "").replace(/[^0-9A-Za-z]/g, "").length === 14 ? "pj" : "pf";
}

const limpa = (s?: string | null) => String(s ?? "").replace(/\s+/g, " ").trim();

/** "Rua X, nº 10, apto 5, Bairro Y, São Paulo/SP, CEP 01234-567" (só o que estiver preenchido). */
export function enderecoTexto(c: Qualificacao) {
  const rua = limpa(c.logradouro);
  const partes = [
    rua ? `${rua}${limpa(c.endereco_numero) ? `, nº ${limpa(c.endereco_numero)}` : ""}` : "",
    limpa(c.complemento),
    limpa(c.bairro),
    [limpa(c.cidade), limpa(c.uf)].filter(Boolean).join("/"),
    onlyDigits(c.cep).length === 8 ? `CEP ${maskCEP(c.cep)}` : "",
  ].filter(Boolean);
  return partes.join(", ");
}

/**
 * Parágrafo de qualificação no padrão das petições brasileiras.
 * PF: NOME, nacionalidade, estado civil, profissão, RG, CPF, endereço, e-mail.
 * PJ: RAZÃO SOCIAL, nome fantasia, CNPJ, sede, representante legal.
 * O que faltar fica de fora (sem lacunas do tipo "___").
 */
export function qualificacaoTexto(c: ClienteQualificavel): string {
  const tipo = tipoDe(c);
  const doc = limpa(c.document) ? formatDoc(c.document) : "";
  const end = enderecoTexto(c);
  const email = limpa(c.email);
  if (tipo === "pj") {
    const razao = (limpa(c.razao_social) || limpa(c.name)).toUpperCase();
    const trechos = [razao];
    if (limpa(c.nome_fantasia)) trechos.push(`nome fantasia "${limpa(c.nome_fantasia)}"`);
    trechos.push("pessoa jurídica de direito privado");
    if (doc) trechos.push(`inscrita no CNPJ sob o nº ${doc}`);
    if (end) trechos.push(`com sede na ${end}`);
    if (email) trechos.push(`e-mail ${email}`);
    let txt = trechos.join(", ");
    const rep = limpa(c.representante_nome);
    if (rep) {
      const repTrechos = [rep.toUpperCase()];
      if (limpa(c.representante_cargo)) repTrechos.push(limpa(c.representante_cargo).toLowerCase());
      if (onlyDigits(c.representante_cpf).length === 11) repTrechos.push(`inscrito(a) no CPF sob o nº ${maskCPF(c.representante_cpf ?? "")}`);
      txt += `, neste ato representada por ${repTrechos.join(", ")}`;
    }
    return `${txt},`;
  }
  const trechos = [limpa(c.name).toUpperCase()];
  if (limpa(c.nacionalidade)) trechos.push(limpa(c.nacionalidade).toLowerCase());
  const ec = estadoCivilLabel(c.estado_civil);
  if (ec) trechos.push(ec.toLowerCase());
  if (limpa(c.profissao)) trechos.push(limpa(c.profissao).toLowerCase());
  if (limpa(c.rg)) trechos.push(`portador(a) do RG nº ${limpa(c.rg)}`);
  if (doc) trechos.push(`inscrito(a) no CPF sob o nº ${doc}`);
  if (end) trechos.push(`residente e domiciliado(a) na ${end}`);
  if (email) trechos.push(`e-mail ${email}`);
  return `${trechos.join(", ")},`;
}

/** Quantos campos da qualificação estão preenchidos (para o aviso "faltam dados"). */
export function camposFaltando(c: ClienteQualificavel): string[] {
  const falta: string[] = [];
  const tipo = tipoDe(c);
  if (!limpa(c.document)) falta.push(tipo === "pj" ? "CNPJ" : "CPF");
  if (tipo === "pf") {
    if (!limpa(c.nacionalidade)) falta.push("nacionalidade");
    if (!limpa(c.estado_civil)) falta.push("estado civil");
    if (!limpa(c.profissao)) falta.push("profissão");
    if (!limpa(c.rg)) falta.push("RG");
  } else if (!limpa(c.representante_nome)) falta.push("representante");
  if (!limpa(c.logradouro) || !limpa(c.cidade)) falta.push("endereço");
  return falta;
}
