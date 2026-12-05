/**
 * Importação de planilha (item 115): campos, reconhecimento automático das colunas e
 * normalização de cada linha. Sem dependências de servidor (usado na tela e na rota /api/import).
 */
import { validarDocumento, onlyDigits, normalizeBusca } from "@/lib/doc";
import { isValidCNJ, maskCNJ, tribunalFromCNJ, cnjDigits } from "@/lib/cnj";

export type ImportKind = "clientes" | "processos";
export const IMPORT_KINDS: ImportKind[] = ["clientes", "processos"];
export const KIND_LABEL: Record<ImportKind, string> = { clientes: "Clientes", processos: "Processos" };

export type FieldDef = { key: string; label: string; required?: boolean; hint?: string; synonyms: string[] };

export const FIELDS: Record<ImportKind, FieldDef[]> = {
  clientes: [
    { key: "name", label: "Nome", required: true, synonyms: ["nome", "cliente", "nomecompleto", "nomedocliente", "razaosocial", "name"] },
    { key: "document", label: "CPF ou CNPJ", hint: "Validamos o dígito.", synonyms: ["cpf", "cnpj", "cpfcnpj", "cpfoucnpj", "documento", "doc"] },
    { key: "email", label: "E-mail", synonyms: ["email", "mail", "correioeletronico"] },
    { key: "phone", label: "Telefone", synonyms: ["telefone", "celular", "fone", "whatsapp", "tel", "contato", "telefones"] },
    { key: "notes", label: "Observações", synonyms: ["observacoes", "observacao", "obs", "notas", "anotacoes"] },
  ],
  processos: [
    { key: "numero", label: "Número CNJ", required: true, hint: "Com ou sem pontuação.", synonyms: ["numero", "processo", "numerodoprocesso", "numeroprocesso", "cnj", "numerocnj", "nprocesso", "nprocesso"] },
    { key: "cliente", label: "Cliente", hint: "Nome ou CPF/CNPJ de cliente já cadastrado.", synonyms: ["cliente", "nomedocliente", "clientes"] },
    { key: "tribunal", label: "Tribunal", hint: "Se vazio, deduzimos pelo número.", synonyms: ["tribunal", "sigladotribunal"] },
    { key: "classe", label: "Classe / ação", synonyms: ["classe", "acao", "tipodeacao", "classeprocessual", "assunto"] },
    { key: "orgao", label: "Vara / órgão", synonyms: ["vara", "orgao", "juizo", "orgaojulgador", "comarca"] },
    { key: "polo", label: "Polo do cliente", hint: "Ativo, passivo ou terceiro.", synonyms: ["polo", "posicao", "poloativopassivo"] },
    { key: "status", label: "Situação", hint: "Ativo, suspenso ou arquivado.", synonyms: ["status", "situacao", "fase"] },
    { key: "notes", label: "Observações", synonyms: ["observacoes", "observacao", "obs", "notas", "anotacoes"] },
  ],
};

export type Mapping = Record<string, number | null>;

export const normHeader = (s: string) => normalizeBusca(s).replace(/[^a-z0-9]/g, "");

/** Liga cada campo à coluna cujo cabeçalho combina com um sinônimo (cada coluna usada uma vez). */
export function guessMapping(kind: ImportKind, headers: string[]): Mapping {
  const norm = headers.map(normHeader);
  const used = new Set<number>();
  const out: Mapping = {};
  for (const f of FIELDS[kind]) {
    let idx = norm.findIndex((h, i) => !used.has(i) && f.synonyms.includes(h));
    if (idx < 0) idx = norm.findIndex((h, i) => !used.has(i) && h.length >= 3 && f.synonyms.some((s) => h.startsWith(s) || (s.length >= 5 && h.includes(s))));
    out[f.key] = idx >= 0 ? idx : null;
    if (idx >= 0) used.add(idx);
  }
  return out;
}

/** Aceita só índices válidos e campos conhecidos. */
export function sanitizeMapping(kind: ImportKind, m: unknown, columns: number): Mapping {
  const src = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
  const out: Mapping = {};
  for (const f of FIELDS[kind]) {
    const v = src[f.key];
    out[f.key] = typeof v === "number" && Number.isInteger(v) && v >= 0 && v < columns ? v : null;
  }
  return out;
}

export const cellOf = (row: string[], m: Mapping, key: string) => {
  const i = m[key];
  return i == null ? "" : String(row[i] ?? "").trim();
};

export type ClientRow = { name: string; document: string | null; email: string | null; phone: string | null; notes: string | null };
export type ProcessRow = {
  numero: string; numero_mask: string; tribunal: string | null; classe: string | null; orgao: string | null;
  polo: "ativo" | "passivo" | "terceiro" | null; status: "ativo" | "suspenso" | "arquivado"; notes: string | null; cliente: string | null;
};

type Ok<T> = { ok: true; data: T };
type Err = { ok: false; error: string };

export function normalizeClientRow(row: string[], m: Mapping): Ok<ClientRow> | Err {
  const name = cellOf(row, m, "name").replace(/\s+/g, " ");
  if (name.length < 2) return { ok: false, error: "Sem nome." };
  if (name.length > 160) return { ok: false, error: "Nome com mais de 160 caracteres." };
  // planilha que guardou o CPF/CNPJ como número perde os zeros à esquerda: devolve antes de validar (o dígito confere)
  let docRaw = cellOf(row, m, "document");
  if (/^\d{9,10}$/.test(docRaw)) docRaw = docRaw.padStart(11, "0");
  else if (/^\d{12,13}$/.test(docRaw)) docRaw = docRaw.padStart(14, "0");
  const doc = validarDocumento(docRaw);
  if (!doc.ok) return { ok: false, error: doc.error };
  const email = cellOf(row, m, "email").toLowerCase() || null;
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return { ok: false, error: "E-mail inválido." };
  const phoneRaw = cellOf(row, m, "phone");
  const phone = phoneRaw || null;
  if (phone) {
    const n = onlyDigits(phone).length;
    if (n < 8 || n > 13) return { ok: false, error: "Telefone inválido." };
  }
  const notes = cellOf(row, m, "notes").slice(0, 2000) || null;
  return { ok: true, data: { name, document: doc.valor, email, phone: phone ? phone.slice(0, 30) : null, notes } };
}

function poloDe(s: string): ProcessRow["polo"] {
  const t = normalizeBusca(s);
  if (!t) return null;
  if (t === "a") return "ativo";
  if (t === "p") return "passivo";
  if (t === "t") return "terceiro";
  if (/^(terceir|interessad|assistente)/.test(t)) return "terceiro";
  if (/^(ativo|polo ativo|autor|requerente|reclamante|exequente|impetrante|apelante|embargante)/.test(t)) return "ativo";
  if (/^(passivo|polo passivo|reu|re$|requerid|reclamad|executad|impetrad|apelad|embargad)/.test(t)) return "passivo";
  return null;
}

function statusDe(s: string): ProcessRow["status"] {
  const t = normalizeBusca(s);
  if (/arquiv|encerrad|baixad|extint|finalizad/.test(t)) return "arquivado";
  if (/suspens|sobrestad/.test(t)) return "suspenso";
  return "ativo";
}

export function normalizeProcessRow(row: string[], m: Mapping): Ok<ProcessRow> | Err {
  const raw = cellOf(row, m, "numero");
  const numero = cnjDigits(raw);
  if (!numero) return { ok: false, error: "Sem número do processo." };
  if (numero.length !== 20) return { ok: false, error: "Número CNJ precisa de 20 dígitos." };
  if (!isValidCNJ(numero)) return { ok: false, error: "Número CNJ inválido (dígito verificador não confere)." };
  const tribunal = (cellOf(row, m, "tribunal").toUpperCase().slice(0, 20) || tribunalFromCNJ(numero)) ?? null;
  return {
    ok: true,
    data: {
      numero, numero_mask: maskCNJ(numero), tribunal,
      classe: cellOf(row, m, "classe").slice(0, 120) || null,
      orgao: cellOf(row, m, "orgao").slice(0, 200) || null,
      polo: poloDe(cellOf(row, m, "polo")),
      status: statusDe(cellOf(row, m, "status")),
      notes: cellOf(row, m, "notes").slice(0, 4000) || null,
      cliente: cellOf(row, m, "cliente").slice(0, 160) || null,
    },
  };
}

export const MAX_IMPORT_ROWS = 3000;
export const MAX_IMPORT_BYTES = 3_000_000;

export type PreviewStatus = "novo" | "duplicado" | "erro";
export type PreviewRow = { line: number; status: PreviewStatus; msg?: string; label: string; sub?: string };
export type PreviewResult = {
  headers: string[];
  mapping: Mapping;
  total: number;
  counts: Record<PreviewStatus, number>;
  clientesNovos: number;
  rows: PreviewRow[];
};
