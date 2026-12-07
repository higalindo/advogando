import type { requireOffice } from "@/lib/auth";
import type { Perm } from "@/lib/permissions";

/** Contexto das partes do Escritório: sessão + permissões já resolvidas. */
export type EscCtx = Awaited<ReturnType<typeof requireOffice>> & { perms: Set<Perm> };

export type EscSearch = {
  aba?: string; parte?: string; tab?: string; semteste?: string; convidar?: string;
  // auditoria
  p?: string; quem?: string; acao?: string; de?: string; ate?: string;
};

export const quando = (ts?: string | null) =>
  ts ? new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : null;

export const NEGADO = "Sua função não dá acesso a esta parte. Fale com um(a) sócio(a) se precisar.";
