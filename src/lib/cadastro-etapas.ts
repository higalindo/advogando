/**
 * Cadastro em etapas (teste grátis de 7 dias): regras puras, sem banco (servidor, navegador e testes).
 *
 *   0. /comecar ............ cria a conta (e-mail + senha ou Google)
 *   1. Plano ............... escolhe o plano (cria o escritório "rascunho" e reserva o teste do e-mail)
 *   2. Cartão .............. cadastra o cartão (começa o teste; ou assina com cobrança hoje se o teste já foi usado)
 *   3. Escritório .......... nome, celular, escritório, cidade (IBGE) e OAB(s) conferidas
 *   → /app/hoje em modo de teste completo
 *
 * A etapa NÃO é confiada ao que o dono do escritório consegue editar pela API do banco (o JSON offices.onboarding e
 * a coluna offices.created_at): "concluído" só vale com o selo do servidor (HMAC, ver cadastro-etapas-servidor.ts) ou
 * com os registros do servidor no histórico (activity_log, que o cliente não grava nem apaga); as etapas
 * "cartão"/"escritório" são deduzidas dos fatos (status, fim do teste e assinatura no cartão).
 */
import { PLANS, UFS, allowsExtraOabs, normalizePlan, planOabLimit } from "@/lib/plans";

/** "aguardando": sócio ou membro de um escritório cujo titular ainda não concluiu o cadastro. */
export type Etapa = "plano" | "cartao" | "escritorio" | "concluido" | "aguardando";

/** Etapas mostradas no cabeçalho do cadastro. */
export const ETAPAS_VISIVEIS = [
  { etapa: "plano", rotulo: "Plano" },
  { etapa: "cartao", rotulo: "Cartão" },
  { etapa: "escritorio", rotulo: "Escritório" },
] as const satisfies readonly { etapa: Etapa; rotulo: string }[];

/** Número (1 a 3) da etapa no cabeçalho; "concluido" conta como depois da última. */
export const numeroDaEtapa = (e: Etapa) => (e === "plano" ? 1 : e === "cartao" ? 2 : e === "escritorio" ? 3 : 4);

/**
 * Escritórios criados antes disto vieram do cadastro antigo (uma tela só, sem etapas) e contam como concluídos
 * (exceto o teste "reservado" sem cartão, que volta para a etapa do cartão) — desde que NÃO tenham o registro
 * "office.draft_created" do servidor (todo rascunho do cadastro em etapas tem). A data sozinha não basta: o dono
 * consegue mudar offices.created_at pela API do banco.
 */
export const CADASTRO_EM_ETAPAS_DESDE = "2026-12-06T00:00:00-03:00";

export type EstadoCadastro = {
  /** A pessoa tem escritório (vínculo atual). Sem escritório: etapa do plano. */
  temEscritorio: boolean;
  /** Papel no escritório atual (owner/admin/member). Só o titular passa pelo cadastro. */
  papel: string | null;
  /** onboarding.etapa como está gravado (informativo: pode ter sido mexido pelo cliente). */
  etapaGravada?: unknown;
  /** onboarding.etapa === "concluido" com o selo do servidor válido. */
  concluidoSelado: boolean;
  /** offices.created_at (editável pelo dono: só vale junto com a ausência do registro do rascunho). */
  criadoEm: string | null;
  status: string;
  trialEndsAt: string | null;
  /** Existe assinatura no cartão viva e confirmada (teste, ativa, paga ou em atraso; tentativa pendente não conta). */
  cartaoVivo: boolean;
  /** Histórico do servidor tem "office.created" (cadastro concluído, antigo ou novo). Consultado sem selo válido. */
  registroConcluido?: boolean;
  /** Histórico do servidor tem "office.draft_created" (rascunho do cadastro em etapas). Na dúvida, true. */
  registroRascunho?: boolean;
};

/** Já tem acesso ou cartão: cortesia/assinatura ativa, teste com cartão correndo, ou assinatura no cartão confirmada. */
export function cartaoSatisfeito(e: Pick<EstadoCadastro, "status" | "trialEndsAt" | "cartaoVivo">): boolean {
  if (e.status === "active" || e.status === "past_due") return true;
  if (e.status === "trialing" && !!e.trialEndsAt) return true;
  return e.cartaoVivo;
}

const criadoAntesDasEtapas = (criadoEm: string | null) => {
  const t = criadoEm ? Date.parse(criadoEm) : NaN;
  return Number.isFinite(t) && t < Date.parse(CADASTRO_EM_ETAPAS_DESDE);
};

/**
 * Cadastro já feito fora do fluxo de etapas atual, confirmado pelo servidor:
 *  - registro "office.created" no histórico (cadastro antigo, ou o novo concluído cujo selo deixou de valer, ex.:
 *    troca do segredo do servidor); ou
 *  - criado antes do cadastro em etapas e SEM o registro do rascunho (o escritório não nasceu no fluxo novo).
 * Não depende de onboarding.etapa (editável): gravar ou apagar a etapa não muda nada.
 */
export function ehCadastroAntigo(e: Pick<EstadoCadastro, "criadoEm" | "registroConcluido" | "registroRascunho">): boolean {
  if (e.registroConcluido === true) return true;
  return e.registroRascunho === false && criadoAntesDasEtapas(e.criadoEm);
}

/** O servidor precisa consultar o histórico? Sempre que o selo de concluído não vale (consulta única: depois, sela). */
export const precisaRegistro = (e: Pick<EstadoCadastro, "temEscritorio" | "concluidoSelado">) => e.temEscritorio && !e.concluidoSelado;

/** O servidor precisa consultar as assinaturas? Só para o titular, quando o status sozinho não resolve o cartão. */
export const precisaAssinaturas = (e: Pick<EstadoCadastro, "temEscritorio" | "papel" | "concluidoSelado" | "status" | "trialEndsAt">) =>
  e.temEscritorio && e.papel === "owner" && !e.concluidoSelado && !cartaoSatisfeito({ ...e, cartaoVivo: false });

/** Teste "reservado" do cadastro antigo: em teste sem data de fim e sem cartão. */
const reservadoSemCartao = (e: Pick<EstadoCadastro, "status" | "trialEndsAt" | "cartaoVivo">) =>
  e.status === "trialing" && !e.trialEndsAt && !e.cartaoVivo;

/** O escritório já concluiu o cadastro (vale para qualquer papel)? */
export function escritorioConcluido(e: EstadoCadastro): boolean {
  if (e.concluidoSelado) return true;
  return ehCadastroAntigo(e);
}

/**
 * Etapa em que a pessoa está. Regras:
 *  - sem escritório → plano;
 *  - sócio ou membro: concluído se o escritório concluiu o cadastro; senão "aguardando" (o titular ainda não
 *    terminou: ninguém usa o produto num rascunho, nem entrando por um convite criado direto na API);
 *  - titular: "concluído" com selo do servidor → concluído;
 *  - titular de cadastro antigo → concluído, exceto o teste reservado sem cartão → cartão;
 *  - senão: sem cartão (nem cortesia/assinatura) → cartão; com → escritório.
 * A cortesia do admin (status active) conta como etapa do cartão cumprida: ao recarregar, vai para o escritório.
 */
export function etapaDoCadastro(e: EstadoCadastro): Etapa {
  if (!e.temEscritorio) return "plano";
  if (e.papel !== "owner") return escritorioConcluido(e) ? "concluido" : "aguardando";
  if (e.concluidoSelado) return "concluido";
  if (ehCadastroAntigo(e)) return reservadoSemCartao(e) ? "cartao" : "concluido";
  return cartaoSatisfeito(e) ? "escritorio" : "cartao";
}

/** O selo pode ser gravado agora (cadastro concluído e sem etapa pendente)? Antigo reservado sem cartão: ainda não. */
export const podeSelar = (e: EstadoCadastro) => !e.concluidoSelado && ehCadastroAntigo(e) && !reservadoSemCartao(e);

/**
 * Para onde vai quem pede uma etapa pela URL (?etapa=plano): só dá para voltar ao plano ANTES do cartão.
 * Qualquer outro pedido fica na etapa calculada.
 */
export function etapaPedida(atual: Etapa, pedida: unknown): Etapa {
  if (pedida === "plano" && atual === "cartao") return "plano";
  return atual;
}

/* ---------------- OABs do cadastro ---------------- */

export type OabEntrada = { uf: string; numero: string };
export type OabNormalizada = { uf: string; numero: string; digitos: string };

/** Limite de OABs do plano (as adicionais só no plano que as aceita). */
export const limiteOabsDoPlano = (plan: unknown, extra = 0) => {
  const p = normalizePlan(plan);
  return planOabLimit(p, allowsExtraOabs(p) ? Math.max(0, Math.trunc(extra) || 0) : 0);
};

/**
 * Confere a lista de OABs do cadastro antes das consultas: linhas sem número saem, UF válida, número com dígitos,
 * sem repetição (mesma UF e número, sem zeros à esquerda), pelo menos 1 e no máximo o limite do plano.
 * `indice` aponta a linha (da lista original) com problema.
 */
export function conferirOabsDoCadastro(lista: readonly OabEntrada[], plan: unknown, extra = 0):
  | { ok: true; oabs: OabNormalizada[] }
  | { ok: false; erro: string; indice?: number } {
  const limite = limiteOabsDoPlano(plan, extra);
  const nome = PLANS[normalizePlan(plan)].name;
  const vistas = new Set<string>();
  const oabs: OabNormalizada[] = [];
  for (let i = 0; i < lista.length; i++) {
    const uf = String(lista[i]?.uf ?? "").trim().toUpperCase();
    const numero = String(lista[i]?.numero ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
    // Linha sem número (mesmo com a UF escolhida, ex.: "Incluir outra OAB" sem preencher) é ignorada.
    if (!numero) continue;
    if (!(UFS as readonly string[]).includes(uf)) return { ok: false, erro: "Escolha a UF da OAB.", indice: i };
    const digitos = numero.replace(/\D/g, "").replace(/^0+/, "");
    if (!digitos) return { ok: false, erro: "Informe o número da OAB.", indice: i };
    const chave = `${uf}:${digitos}`;
    if (vistas.has(chave)) return { ok: false, erro: `A OAB/${uf} ${digitos} está repetida.`, indice: i };
    vistas.add(chave);
    oabs.push({ uf, numero, digitos });
  }
  if (!oabs.length) return { ok: false, erro: "Informe pelo menos 1 OAB.", indice: 0 };
  if (oabs.length > limite) {
    return { ok: false, erro: `O plano ${nome} monitora até ${limite} ${limite === 1 ? "OAB" : "OABs"}. Tire ${oabs.length - limite}; depois do cadastro, dá para trocar de plano em Escritório › Plano.` };
  }
  return { ok: true, oabs };
}
