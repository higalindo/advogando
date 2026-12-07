/**
 * Regra de permanência da OAB: uma OAB incluída (ou reativada) só pode ser pausada/removida depois de 1 mês de uso.
 * Evita trocar OABs no meio do mês para monitorar mais advogados do que o plano permite.
 * Vale para cada OAB, quantas o escritório tiver. A desativação feita pelo sistema (plano rebaixado, falta de
 * pagamento) não passa por aqui.
 */

export type OabPermanencia = { active?: boolean | null; ativada_em?: string | null; created_at?: string | null };

/** Início do mês de uso: a última ativação (ativada_em) ou, sem ela, a inclusão (created_at). */
export function inicioDoUso(o: OabPermanencia): Date | null {
  for (const v of [o.ativada_em, o.created_at]) {
    if (!v) continue;
    const t = Date.parse(v);
    if (Number.isFinite(t)) return new Date(t);
  }
  return null;
}

/** Mesmo dia do mês seguinte (31/01 → 28 ou 29/02, o último dia do mês quando o dia não existe). */
export function umMesDepois(d: Date): Date {
  const r = new Date(d.getTime());
  const dia = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + 1);
  const ultimo = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(dia, ultimo));
  return r;
}

export type Liberacao = { pode: true } | { pode: false; liberaEm: Date };

/** A OAB ativa já pode ser pausada/removida? Sem data conhecida, libera (não trava contas antigas por falta de dado). */
export function podeRemoverOab(o: OabPermanencia, agora: number = Date.now()): Liberacao {
  if (o.active === false) return { pode: true };
  const inicio = inicioDoUso(o);
  if (!inicio) return { pode: true };
  const liberaEm = umMesDepois(inicio);
  return agora >= liberaEm.getTime() ? { pode: true } : { pode: false, liberaEm };
}

const dataBr = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

export function mensagemPermanencia(liberaEm: Date) {
  return `Cada OAB fica pelo menos 1 mês no escritório depois de incluída ou reativada. Esta pode ser pausada a partir de ${dataBr(liberaEm)}.`;
}

export const rotuloLiberacao = (liberaEm: Date) => `Pode pausar a partir de ${dataBr(liberaEm)}`;
