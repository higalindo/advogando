/**
 * Financeiro: divisão de honorários entre sócios e advogados.
 * Funções PURAS (sem servidor, sem banco, sem imports): servem ao servidor, aos formulários e aos testes
 * (tests/financeiro-encargos.test.ts).
 *
 * Regra de divisão (gravada em JSON em fin_settings.split_rules = padrão do escritório e
 * fin_contracts.split_rules = regra do contrato; null no contrato = segue o padrão):
 *   { escritorio_pct: 10, membros: [{ user_id, pct }], desde: "AAAA-MM-DD" }
 *  - escritorio_pct: "taxa do escritório", separada ANTES da divisão (0 a 100);
 *  - membros: percentuais do que sobra, somando exatamente 100 (lista vazia = este contrato não é dividido);
 *  - desde: só recebimentos a partir desta data entram na divisão (não reescreve o passado).
 */

export type MembroRegra = { user_id: string; pct: number };
export type RegraDivisao = { escritorio_pct: number; membros: MembroRegra[]; desde: string | null };

export type Parte = { user_id: string | null; kind: "escritorio" | "membro"; pct: number; cents: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Percentual com até 2 casas → inteiro em centésimos (33,33 → 3333). */
const centesimos = (pct: number) => Math.round(pct * 100);

/** Lê uma regra gravada (JSON do banco ou do formulário). Devolve null se não for uma regra. */
export function lerRegra(raw: unknown): RegraDivisao | null {
  let v = raw;
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as { escritorio_pct?: unknown; membros?: unknown; desde?: unknown };
  const esc = Number(o.escritorio_pct ?? 0);
  if (!Array.isArray(o.membros)) return null;
  const membros: MembroRegra[] = [];
  for (const m of o.membros) {
    const uid = String((m as { user_id?: unknown })?.user_id ?? "");
    const pct = Number((m as { pct?: unknown })?.pct);
    if (!UUID.test(uid) || !Number.isFinite(pct)) return null;
    membros.push({ user_id: uid.toLowerCase(), pct });
  }
  const desde = typeof o.desde === "string" && ISO.test(o.desde) ? o.desde : null;
  return { escritorio_pct: Number.isFinite(esc) ? esc : 0, membros, desde };
}

/** Confere a regra: taxa do escritório 0–100, membros sem repetição, cada um > 0 e soma exatamente 100%. */
export function validarRegra(r: RegraDivisao): string | null {
  if (!(r.escritorio_pct >= 0 && r.escritorio_pct <= 100) || Math.abs(centesimos(r.escritorio_pct) - r.escritorio_pct * 100) > 1e-6) {
    return "Taxa do escritório: de 0 a 100%, com até 2 casas.";
  }
  if (!r.membros.length) return null; // sem divisão
  const vistos = new Set<string>();
  let soma = 0;
  for (const m of r.membros) {
    if (vistos.has(m.user_id)) return "A mesma pessoa aparece duas vezes na divisão.";
    vistos.add(m.user_id);
    if (!(m.pct > 0 && m.pct <= 100) || Math.abs(centesimos(m.pct) - m.pct * 100) > 1e-6) return "Cada percentual: de 0,01 a 100, com até 2 casas.";
    soma += centesimos(m.pct);
  }
  if (soma !== 10_000) return `Os percentuais das pessoas somam ${(soma / 100).toLocaleString("pt-BR")}%. Precisam somar 100%.`;
  return null;
}

/** Regra que vale para um título: a do contrato (se houver), senão o padrão do escritório. */
export function regraEfetiva(contrato: RegraDivisao | null | undefined, escritorio: RegraDivisao | null | undefined): RegraDivisao | null {
  return contrato ?? escritorio ?? null;
}

/** A regra divide alguma coisa? (precisa de pelo menos uma pessoa). */
export const divide = (r: RegraDivisao | null | undefined): r is RegraDivisao => !!r && r.membros.length > 0;

/**
 * Divide um valor recebido.
 *  1) Taxa do escritório: total × escritorio_pct, arredondado ao centavo (meio para cima).
 *  2) O restante é dividido pelos percentuais das pessoas (soma 100%) pelo método dos maiores restos:
 *     cada pessoa recebe o piso da sua parte; os centavos que sobram vão, um a um, para quem teve o maior
 *     resto; empate de resto → maior percentual; empate de percentual → menor user_id (ordem alfabética).
 *     O resultado é determinístico e a soma das partes é sempre igual ao total.
 * Regra sem pessoas: nada é dividido (lista vazia).
 */
export function dividirValor(totalCents: number, regra: RegraDivisao | null | undefined): Parte[] {
  if (!divide(regra) || !Number.isSafeInteger(totalCents) || totalCents <= 0) return [];
  const escH = centesimos(regra.escritorio_pct);
  const escritorio = Math.floor((totalCents * escH * 2 + 10_000) / 20_000); // meio para cima
  const resto = totalCents - escritorio;
  const ms = regra.membros.map((m) => {
    const h = centesimos(m.pct);
    const bruto = resto * h; // inteiro (centavos × centésimos de %)
    return { user_id: m.user_id, pct: m.pct, h, base: Math.floor(bruto / 10_000), sobra: bruto % 10_000 };
  });
  let falta = resto - ms.reduce((s, m) => s + m.base, 0);
  const ordem = [...ms].sort((a, b) => b.sobra - a.sobra || b.h - a.h || a.user_id.localeCompare(b.user_id));
  const extra = new Map<string, number>();
  for (let i = 0; falta > 0 && ordem.length; i = (i + 1) % ordem.length) {
    extra.set(ordem[i].user_id, (extra.get(ordem[i].user_id) ?? 0) + 1);
    falta--;
  }
  const out: Parte[] = [];
  if (escH > 0) out.push({ user_id: null, kind: "escritorio", pct: regra.escritorio_pct, cents: escritorio });
  for (const m of ms) out.push({ user_id: m.user_id, kind: "membro", pct: m.pct, cents: m.base + (extra.get(m.user_id) ?? 0) });
  return out;
}

/** Soma por pessoa (chave "escritorio" para a taxa do escritório). */
export function somarPorPessoa(partes: { user_id: string | null; kind: string; cents: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of partes) {
    const k = p.kind === "escritorio" || !p.user_id ? "escritorio" : p.user_id;
    m.set(k, (m.get(k) ?? 0) + p.cents);
  }
  return m;
}

/** O recebimento entra na divisão? Receita de honorário (não reembolso de despesa) paga a partir de `desde`. */
export function entraNaDivisao(input: { tipo: string | null; paidOn: string; regra: RegraDivisao | null | undefined }): boolean {
  if (!divide(input.regra)) return false;
  if (input.tipo === "reembolso") return false;
  return !input.regra.desde || input.paidOn >= input.regra.desde;
}

/* ---------- CSV ---------- */

/** Célula de CSV (separador ;): protege contra fórmula no Excel e põe aspas quando precisa. */
export function celulaCSV(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Centavos → "1234,56" (CSV brasileiro). */
export const centavosCSV = (c: number) => `${c < 0 ? "-" : ""}${(Math.abs(c) / 100).toFixed(2).replace(".", ",")}`;

/** CSV com BOM (Excel abre com acentos certos), separador ; e quebra CRLF. */
export function montarCSV(cabecalho: string[], linhas: (string | number | null)[][]): string {
  const head = cabecalho.map(celulaCSV).join(";");
  const body = linhas.map((l) => l.map((v) => celulaCSV(v)).join(";"));
  return `﻿${[head, ...body].join("\r\n")}\r\n`;
}
