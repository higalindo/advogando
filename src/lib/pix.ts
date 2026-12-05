/**
 * Pix "copia e cola" estático (BR Code) — padrão EMV QRCPS-MPM do Manual de Padrões para Iniciação do Pix (BCB).
 * Sem dependências de servidor: pode ser usado em componentes do cliente.
 *
 * Estrutura gerada (ID + tamanho com 2 dígitos + valor):
 *   00 Payload Format Indicator = "01"
 *   26 Merchant Account Information: 00 GUI "br.gov.bcb.pix", 01 chave, 02 descrição (opcional)
 *   52 MCC = "0000" · 53 moeda = "986" (BRL) · 54 valor (opcional) · 58 país = "BR"
 *   59 nome do recebedor (até 25) · 60 cidade (até 15)
 *   62 Additional Data: 05 txid (até 25, alfanumérico; "***" quando não há)
 *   63 CRC16-CCITT (polinômio 0x1021, inicial 0xFFFF) sobre todo o texto, incluindo "6304".
 */
import { isValidCPF, isValidCNPJ, normalizeDoc, onlyDigits } from "@/lib/doc";

export type PixKeyType = "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";

export const PIX_KEY_LABEL: Record<PixKeyType, string> = {
  cpf: "CPF",
  cnpj: "CNPJ",
  email: "E-mail",
  telefone: "Celular",
  aleatoria: "Chave aleatória",
};

/** CRC16-CCITT-FALSE em hexadecimal maiúsculo com 4 dígitos. */
export function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= (payload.charCodeAt(i) & 0xff) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

/** Remove acentos e tudo o que não é ASCII imprimível (o BR Code conta tamanho em bytes). */
export function asciiPix(s: string | null | undefined, max: number) {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CPF_MASK_RE = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/;

export type PixKeyCheck = { ok: true; key: string; type: PixKeyType } | { ok: false; error: string };

function phoneKey(raw: string): string | null {
  let d = onlyDigits(raw);
  if (d.startsWith("55") && d.length === 13) d = d.slice(2);
  // Chave Pix de telefone é só celular: DDD sem zero + 9 + 8 dígitos (fixo não pode ser chave).
  if (d.length !== 11 || !/^[1-9][1-9]9/.test(d)) return null;
  return `+55${d}`;
}

/**
 * Valida e normaliza a chave Pix. Sem `type`, deduz pelo formato
 * (11 dígitos: CPF se o DV conferir ou se vier com máscara de CPF; celular só com DDD + 9; senão, "CPF inválido").
 */
export function normalizePixKey(raw: string | null | undefined, type?: PixKeyType | null): PixKeyCheck {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: false, error: "Informe a chave Pix." };
  const t: PixKeyType | null = type ?? detectPixKeyType(s);
  switch (t) {
    case "cpf": {
      const d = onlyDigits(s);
      return isValidCPF(d) ? { ok: true, key: d, type: "cpf" } : { ok: false, error: "CPF inválido. Confira os dígitos." };
    }
    case "cnpj": {
      const d = normalizeDoc(s);
      return isValidCNPJ(d) ? { ok: true, key: d, type: "cnpj" } : { ok: false, error: "CNPJ inválido. Confira os dígitos." };
    }
    case "email": {
      const e = s.toLowerCase();
      return EMAIL_RE.test(e) && e.length <= 77 && /^[\x20-\x7E]+$/.test(e)
        ? { ok: true, key: e, type: "email" } : { ok: false, error: "E-mail inválido." };
    }
    case "telefone": {
      const p = phoneKey(s);
      return p ? { ok: true, key: p, type: "telefone" } : { ok: false, error: "Celular inválido. Use DDD + número." };
    }
    case "aleatoria":
      return UUID_RE.test(s) ? { ok: true, key: s.toLowerCase(), type: "aleatoria" } : { ok: false, error: "Chave aleatória inválida." };
    default:
      return { ok: false, error: "Não reconhecemos essa chave. Escolha o tipo." };
  }
}

export function detectPixKeyType(raw: string): PixKeyType | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.includes("@")) return "email";
  if (UUID_RE.test(s)) return "aleatoria";
  if (s.startsWith("+")) return "telefone";
  const doc = normalizeDoc(s);
  const d = onlyDigits(s);
  // Máscara de CPF (000.000.000-00) é sempre CPF, mesmo com dígito errado (aí o aviso é "CPF inválido").
  if (CPF_MASK_RE.test(s)) return "cpf";
  if (d.length === 11 && d === doc) {
    if (isValidCPF(d)) return "cpf";
    // Só vira celular se tiver cara de celular (DDD válido + 9); senão é um CPF digitado errado.
    return phoneKey(s) ? "telefone" : "cpf";
  }
  if (doc.length === 14) return "cnpj";
  if (d.length === 10 || d.length === 12 || d.length === 13) return "telefone";
  return null;
}

export type PixInput = {
  key: string;
  name: string;
  city: string;
  amountCents?: number | null;
  /** Identificador (até 25 letras/números). Estático sem txid usa "***". */
  txid?: string | null;
  /** Mensagem ao pagador (vai no campo 26/02; cortada para caber). */
  description?: string | null;
};

/** Monta o texto "copia e cola". Lança se a chave estiver vazia ou o valor for inválido. */
export function buildPixPayload(input: PixInput): string {
  const key = input.key.trim();
  if (!key) throw new Error("Chave Pix vazia.");
  const gui = tlv("00", "br.gov.bcb.pix") + tlv("01", key);
  // O campo 26 inteiro tem no máximo 99 caracteres; a descrição usa o que sobrar (menos 4 do ID+tamanho).
  const room = 99 - gui.length - 4;
  const desc = room > 0 ? asciiPix(input.description, room) : "";
  const mai = gui + (desc ? tlv("02", desc) : "");
  if (mai.length > 99) throw new Error("Chave Pix longa demais.");

  let amount = "";
  if (input.amountCents != null) {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > 99_999_999_999) throw new Error("Valor inválido.");
    amount = (input.amountCents / 100).toFixed(2);
  }
  const name = asciiPix(input.name, 25).toUpperCase() || "RECEBEDOR";
  const city = asciiPix(input.city, 15).toUpperCase() || "BRASIL";
  const txid = String(input.txid ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";

  const body =
    tlv("00", "01") +
    tlv("26", mai) +
    tlv("52", "0000") +
    tlv("53", "986") +
    (amount ? tlv("54", amount) : "") +
    tlv("58", "BR") +
    tlv("59", name) +
    tlv("60", city) +
    tlv("62", tlv("05", txid)) +
    "6304";
  return body + crc16(body);
}

/** Versão que nunca lança (para telas): devolve null se faltar configuração. */
export function tryPixPayload(input: Partial<PixInput> | null | undefined): string | null {
  if (!input?.key) return null;
  try {
    return buildPixPayload({ key: input.key, name: input.name ?? "", city: input.city ?? "", amountCents: input.amountCents, txid: input.txid, description: input.description });
  } catch {
    return null;
  }
}
