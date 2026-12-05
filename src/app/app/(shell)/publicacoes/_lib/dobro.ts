/**
 * Prazo em dobro por "para quem corre" (item 35). Puro: usado no cliente (formulário),
 * na server action (validação) e na explicação "Como contamos".
 */

/** Versão das regras de contagem registrada em cada recálculo feito pela tela ("Como contamos"). */
export const MOTOR_VERSAO = "regras-nacionais-2026.12";

export type DobroMotivo ="comum" | "fazenda" | "inss" | "mp" | "defensoria" | "litisconsortes";

export const DOBRO_ORDEM: DobroMotivo[] = ["comum", "fazenda", "inss", "mp", "defensoria", "litisconsortes"];

export const DOBRO: Record<DobroMotivo, { label: string; curto: string; dobra: boolean; fundamento: string | null; aviso: string | null }> = {
  comum: {
    label: "Parte comum (prazo simples)", curto: "Prazo simples", dobra: false, fundamento: null, aviso: null,
  },
  fazenda: {
    label: "Fazenda Pública (União, estado, município, autarquia ou fundação)", curto: "Em dobro · Fazenda Pública", dobra: true,
    fundamento: "CPC, art. 183 — prazo em dobro para a Fazenda Pública.",
    aviso: "Não vale quando a lei fixa prazo próprio para o ente (CPC, art. 183, §2º) nem nos Juizados Especiais Federais e da Fazenda Pública.",
  },
  inss: {
    label: "INSS", curto: "Em dobro · INSS", dobra: true,
    fundamento: "CPC, art. 183 — o INSS é autarquia federal.",
    aviso: "Não vale nos Juizados Especiais Federais (Lei 10.259/2001, art. 9º).",
  },
  mp: {
    label: "Ministério Público", curto: "Em dobro · Ministério Público", dobra: true,
    fundamento: "CPC, art. 180 — prazo em dobro para o Ministério Público.",
    aviso: "Não vale quando a lei fixa prazo próprio para o MP (CPC, art. 180, §2º).",
  },
  defensoria: {
    label: "Defensoria Pública ou núcleo de prática jurídica", curto: "Em dobro · Defensoria", dobra: true,
    fundamento: "CPC, art. 186 — prazo em dobro para a Defensoria Pública (vale também para o §3º).",
    aviso: null,
  },
  litisconsortes: {
    label: "Litisconsortes com advogados de escritórios diferentes", curto: "Litisconsortes · sem dobro no eletrônico", dobra: false,
    fundamento: "CPC, art. 229 — litisconsortes com procuradores de escritórios distintos.",
    aviso: "Só em autos físicos. Em processo eletrônico não há dobro (CPC, art. 229, §2º).",
  },
};

export const isDobroMotivo = (v: unknown): v is DobroMotivo => typeof v === "string" && (DOBRO_ORDEM as string[]).includes(v);

/**
 * Lê o motivo de onde ele estiver: coluna deadlines.dobro_motivo, ou explanation.dobro_para
 * (lançamento manual da Agenda usa "nao" e "litisconsorte").
 */
export function normalizarDobro(v: unknown): DobroMotivo | null {
  if (isDobroMotivo(v)) return v;
  if (v === "nao") return "comum";
  if (v === "litisconsorte") return "litisconsortes";
  return null;
}

/**
 * Rótulo curto da escolha atual. `motivo` nulo com `emDobro` = marcado em dobro sem dizer para quem.
 * `dobra` é o caso típico (processo eletrônico, fora dos Juizados); quem decide de fato é regraDobro (prazos.ts),
 * por isso o rótulo segue o em_dobro gravado quando os dois divergem.
 */
export function dobroResumo(motivo: string | null | undefined, emDobro: boolean): string {
  if (isDobroMotivo(motivo)) {
    const d = DOBRO[motivo];
    if (d.dobra === emDobro) return d.curto;
    return emDobro ? `Em dobro · ${d.label}` : `Prazo simples · ${motivo === "litisconsortes" ? "processo eletrônico" : "Juizado Especial"}`;
  }
  return emDobro ? "Em dobro (para quem corre não informado)" : DOBRO.comum.curto;
}
