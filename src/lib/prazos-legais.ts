/**
 * Tabela fixa de prazos legais por RITO e ATO (conferida na lei vigente em 07/12/2026: CPC, CLT, CPP, Lei 9.099,
 * ECA, LEP, Lei 8.038). Corrige o número e a contagem que a IA lê quando o prazo vem da LEI (a decisão não fixou
 * outro): a IA diz qual é o ato (chave genérica, ex.: "apelacao"); o rito sai da classe/órgão/área; o número sai daqui.
 *
 * Regras de contagem por rito:
 *  - cível (CPC) e Juizados cíveis (Lei 9.099 art. 12-A): dias úteis (CPC 219);
 *  - trabalhista (CLT 775): dias úteis; a CLT vale primeiro e o CPC só onde ela não tem regra (CLT 769);
 *  - penal (CPP 798), JECRIM e ECA (art. 152, §2º): dias corridos.
 * Funções puras (sem servidor), testadas em tests/prazos-legais.test.ts.
 */

export type Rito = "civel" | "juizado_civel" | "trabalhista" | "penal" | "jecrim" | "eca";
export const RITOS: readonly Rito[] = ["civel", "juizado_civel", "trabalhista", "penal", "jecrim", "eca"];
export const isRito = (v: unknown): v is Rito => typeof v === "string" && (RITOS as readonly string[]).includes(v);

/** Atos genéricos que a IA pode indicar em "prazo_ato". */
export const ATOS_PRAZO = [
  "contestacao", "replica", "manifestacao_generica", "manifestacao_documentos", "emenda_inicial", "especificacao_provas",
  "quesitos_assistente", "manifestacao_laudo", "alegacoes_finais",
  "apelacao", "razoes_apelacao", "contrarrazoes", "recurso_adesivo", "agravo_instrumento", "agravo_interno",
  "embargos_declaracao", "recurso_especial", "recurso_extraordinario", "agravo_resp_re", "embargos_divergencia",
  "pagamento_cumprimento", "impugnacao_cumprimento", "pagamento_execucao", "alimentos_pagamento", "embargos_execucao",
  "embargos_monitorios",
  "agravo_peticao", "impugnacao_calculos", "embargos_tst", "excecao_incompetencia",
  "recurso_sentido_estrito", "razoes_rese", "embargos_infringentes", "agravo_execucao_penal", "resposta_acusacao",
  "defesa_previa", "rol_testemunhas_plenario", "recurso_ordinario_hc",
] as const;
export type AtoPrazo = (typeof ATOS_PRAZO)[number];
export const isAtoPrazo = (v: unknown): v is AtoPrazo => typeof v === "string" && (ATOS_PRAZO as readonly string[]).includes(v);

/** Atos que são recurso (na Justiça do Trabalho, o dobro da Fazenda só vale para recurso: DL 779/69, art. 1º, III). */
export const ATOS_RECURSO: ReadonlySet<AtoPrazo> = new Set<AtoPrazo>([
  "apelacao", "razoes_apelacao", "recurso_adesivo", "agravo_instrumento", "agravo_interno", "embargos_declaracao",
  "recurso_especial", "recurso_extraordinario", "agravo_resp_re", "embargos_divergencia", "agravo_peticao", "embargos_tst",
  "recurso_sentido_estrito", "razoes_rese", "embargos_infringentes", "agravo_execucao_penal", "recurso_ordinario_hc",
]);

export type PrazoLegal = { dias: number; contagem: "uteis" | "corridos"; fundamento: string; nome: string; aviso?: string };

type Linha = Omit<PrazoLegal, "contagem">;
const U = (nome: string, dias: number, fundamento: string, aviso?: string): Linha => ({ nome, dias, fundamento, ...(aviso ? { aviso } : {}) });

const CIVEL: Partial<Record<AtoPrazo, Linha>> = {
  contestacao: U("Contestação", 15, "CPC art. 335"),
  replica: U("Réplica", 15, "CPC arts. 350 e 351"),
  manifestacao_generica: U("Manifestação (sem prazo fixado)", 5, "CPC art. 218, §3º"),
  manifestacao_documentos: U("Manifestação sobre documentos", 15, "CPC art. 437, §1º"),
  emenda_inicial: U("Emenda à inicial", 15, "CPC art. 321"),
  especificacao_provas: U("Especificação de provas", 5, "CPC art. 218, §3º (sem prazo fixado pelo juiz)"),
  quesitos_assistente: U("Quesitos e assistente técnico", 15, "CPC art. 465, §1º"),
  manifestacao_laudo: U("Manifestação sobre o laudo", 15, "CPC art. 477, §1º"),
  alegacoes_finais: U("Alegações finais / memoriais", 15, "CPC art. 364, §2º"),
  apelacao: U("Apelação", 15, "CPC arts. 1.003, §5º, e 1.009"),
  razoes_apelacao: U("Apelação (razões)", 15, "CPC arts. 1.003, §5º, e 1.010 (razões vão com a interposição)"),
  contrarrazoes: U("Contrarrazões", 15, "CPC arts. 1.003, §5º, e 1.010, §1º"),
  recurso_adesivo: U("Recurso adesivo", 15, "CPC art. 997, §2º, I"),
  agravo_instrumento: U("Agravo de instrumento", 15, "CPC arts. 1.003, §5º, e 1.015"),
  agravo_interno: U("Agravo interno", 15, "CPC arts. 1.021 e 1.070"),
  embargos_declaracao: U("Embargos de declaração", 5, "CPC art. 1.023"),
  recurso_especial: U("Recurso especial", 15, "CPC arts. 1.003, §5º, e 1.029"),
  recurso_extraordinario: U("Recurso extraordinário", 15, "CPC arts. 1.003, §5º, e 1.029"),
  agravo_resp_re: U("Agravo em recurso especial/extraordinário", 15, "CPC arts. 1.003, §5º, e 1.042"),
  embargos_divergencia: U("Embargos de divergência", 15, "CPC arts. 1.003, §5º, e 1.043"),
  pagamento_cumprimento: U("Pagamento no cumprimento de sentença", 15, "CPC art. 523"),
  impugnacao_cumprimento: U("Impugnação ao cumprimento de sentença", 15, "CPC art. 525"),
  pagamento_execucao: U("Pagamento na execução de título extrajudicial", 3, "CPC art. 829"),
  alimentos_pagamento: U("Alimentos: pagar, provar ou justificar", 3, "CPC art. 528"),
  embargos_execucao: U("Embargos à execução", 15, "CPC art. 915"),
  embargos_monitorios: U("Ação monitória: pagamento ou embargos", 15, "CPC arts. 701 e 702"),
};

/** Juizados cíveis (JEC, JEF, JEFAZ): recursos da Lei 9.099; o resto segue o CPC só onde é compatível. */
const JUIZADO_CIVEL: Partial<Record<AtoPrazo, Linha>> = {
  apelacao: U("Recurso inominado", 10, "Lei 9.099/95, art. 42 (dias úteis, art. 12-A)"),
  razoes_apelacao: U("Recurso inominado", 10, "Lei 9.099/95, art. 42 (razões com a interposição)"),
  contrarrazoes: U("Contrarrazões ao recurso inominado", 10, "Lei 9.099/95, art. 42, §2º"),
  embargos_declaracao: U("Embargos de declaração", 5, "Lei 9.099/95, art. 49"),
  manifestacao_generica: CIVEL.manifestacao_generica,
  emenda_inicial: CIVEL.emenda_inicial,
  pagamento_cumprimento: CIVEL.pagamento_cumprimento,
  recurso_extraordinario: CIVEL.recurso_extraordinario,
  agravo_resp_re: CIVEL.agravo_resp_re,
};

/** CLT primeiro; CPC só onde a CLT não tem regra (CLT art. 769). */
const TRABALHISTA: Partial<Record<AtoPrazo, Linha>> = {
  apelacao: U("Recurso ordinário", 8, "CLT art. 895; Lei 5.584/70, art. 6º"),
  razoes_apelacao: U("Recurso ordinário", 8, "CLT art. 895 (razões com a interposição)"),
  contrarrazoes: U("Contrarrazões", 8, "CLT art. 900; Lei 5.584/70, art. 6º"),
  recurso_adesivo: U("Recurso adesivo", 8, "Súmula 283 do TST; Lei 5.584/70, art. 6º"),
  recurso_especial: U("Recurso de revista", 8, "CLT art. 896; Lei 5.584/70, art. 6º"),
  agravo_instrumento: U("Agravo de instrumento", 8, "CLT art. 897, b"),
  agravo_peticao: U("Agravo de petição", 8, "CLT art. 897, a"),
  agravo_interno: U("Agravo interno/regimental", 8, "Lei 5.584/70, art. 6º; IN 39/2016 do TST, art. 1º, §2º"),
  embargos_declaracao: U("Embargos de declaração", 5, "CLT art. 897-A"),
  embargos_execucao: U("Embargos à execução", 5, "CLT art. 884"),
  impugnacao_calculos: U("Impugnação aos cálculos de liquidação", 8, "CLT art. 879, §2º"),
  embargos_tst: U("Embargos no TST", 8, "CLT art. 894"),
  excecao_incompetencia: U("Exceção de incompetência territorial", 5, "CLT art. 800"),
  recurso_extraordinario: U("Recurso extraordinário", 15, "CPC art. 1.003, §5º (aplicado na Justiça do Trabalho)"),
  manifestacao_generica: U("Manifestação (sem prazo fixado)", 5, "CPC art. 218, §3º, aplicado de forma subsidiária (CLT art. 769)"),
};

const PENAL: Partial<Record<AtoPrazo, Linha>> = {
  apelacao: U("Apelação criminal (interposição)", 5, "CPP art. 593"),
  razoes_apelacao: U("Razões de apelação", 8, "CPP art. 600"),
  contrarrazoes: U("Contrarrazões de apelação", 8, "CPP art. 600"),
  recurso_sentido_estrito: U("Recurso em sentido estrito (interposição)", 5, "CPP art. 586"),
  razoes_rese: U("Razões/contrarrazões do recurso em sentido estrito", 2, "CPP art. 588"),
  embargos_declaracao: U("Embargos de declaração", 2, "CPP arts. 382 e 619"),
  embargos_infringentes: U("Embargos infringentes e de nulidade", 10, "CPP art. 609, parágrafo único"),
  agravo_execucao_penal: U("Agravo em execução", 5, "LEP art. 197; Súmula 700 do STF"),
  resposta_acusacao: U("Resposta à acusação", 10, "CPP arts. 396 e 406"),
  alegacoes_finais: U("Alegações finais por memoriais", 5, "CPP art. 403, §3º"),
  defesa_previa: U("Defesa prévia (Lei de Drogas)", 10, "Lei 11.343/2006, art. 55"),
  rol_testemunhas_plenario: U("Rol de testemunhas para o plenário do júri", 5, "CPP art. 422"),
  recurso_especial: U("Recurso especial criminal", 15, "CPC art. 1.003, §5º, contado em dias corridos (CPP art. 798)"),
  recurso_extraordinario: U("Recurso extraordinário criminal", 15, "CPC art. 1.003, §5º, contado em dias corridos (CPP art. 798)"),
  agravo_resp_re: U("Agravo em recurso especial/extraordinário criminal", 15, "CPC art. 1.042, contado em dias corridos (CPP art. 798)"),
  agravo_interno: U("Agravo regimental/interno criminal", 5, "Lei 8.038/90, art. 39"),
  recurso_ordinario_hc: U("Recurso ordinário em habeas corpus", 5, "Lei 8.038/90, art. 30"),
};

const JECRIM: Partial<Record<AtoPrazo, Linha>> = {
  apelacao: U("Apelação no JECRIM (já com as razões)", 10, "Lei 9.099/95, art. 82, §1º"),
  razoes_apelacao: U("Apelação no JECRIM (já com as razões)", 10, "Lei 9.099/95, art. 82, §1º"),
  contrarrazoes: U("Contrarrazões no JECRIM", 10, "Lei 9.099/95, art. 82, §2º"),
  embargos_declaracao: U("Embargos de declaração no JECRIM", 5, "Lei 9.099/95, art. 83, §1º"),
};

const ECA: Partial<Record<AtoPrazo, Linha>> = {
  apelacao: U("Apelação (ECA)", 10, "ECA art. 198, II"),
  razoes_apelacao: U("Apelação (ECA)", 10, "ECA art. 198, II"),
  contrarrazoes: U("Contrarrazões (ECA)", 10, "ECA art. 198, II"),
  agravo_instrumento: U("Agravo de instrumento (ECA)", 10, "ECA art. 198, II"),
  embargos_declaracao: U("Embargos de declaração (ECA)", 5, "ECA art. 198, II, c/c CPC art. 1.023"),
  defesa_previa: U("Defesa prévia no ato infracional", 3, "ECA art. 186, §3º"),
};

const TABELAS: Record<Rito, Partial<Record<AtoPrazo, Linha>>> = {
  civel: CIVEL, juizado_civel: JUIZADO_CIVEL, trabalhista: TRABALHISTA, penal: PENAL, jecrim: JECRIM, eca: ECA,
};

/** Rito penal, JECRIM ou ECA: dias corridos sempre. */
export const ritoCorrido = (r: Rito) => r === "penal" || r === "jecrim" || r === "eca";

const norm = (s?: string | null) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Rito do processo pela classe, órgão, tribunal e área lida pela IA (nessa ordem de confiança).
 * Sem sinal nenhum: cível (CPC), que é o caso mais comum.
 */
export function ritoDoProcesso(i: { classe?: string | null; orgao?: string | null; tribunal?: string | null; area?: string | null }): Rito {
  const co = norm(`${i.classe ?? ""} ${i.orgao ?? ""}`);
  const trib = norm(i.tribunal);
  const area = norm(i.area);
  const juizado = /juizado|\bjec(rim)?\b|\bjef(az)?\b|turma recursal/.test(co);
  const penalCo = /criminal|\bpenal\b|execucao (da )?pena|\bjuri\b|habeas corpus|inquerito policial|sentido estrito|acao penal|\bcrime/.test(co);
  if (/infancia|juventude|ato infracional/.test(co)) return "eca";
  if (/^(trt|tst)/.test(trib) || /vara do trabalho|trabalhista|reclamacao trabalhista|\btrt\b/.test(co)) return "trabalhista";
  if (juizado && (penalCo || /juizado especial criminal|\bjecrim\b/.test(co))) return "jecrim";
  if (penalCo) return "penal";
  if (juizado) return "juizado_civel";
  // Só a área da IA (classe/órgão sem sinal)
  if (/infracional|infancia/.test(area)) return "eca";
  if (/trabalh/.test(area)) return "trabalhista";
  if (/penal|criminal/.test(area)) return "penal";
  return "civel";
}

/** Contravenção penal: razões e contrarrazões de apelação em 3 dias (CPP art. 600). */
const ehContravencao = (texto?: string | null) => /contravenc/.test(norm(texto));

/** Prazo legal do ato no rito. null = ato sem linha na tabela para esse rito (vale a leitura da IA). */
export function prazoLegal(rito: Rito, ato: AtoPrazo, texto?: string | null): PrazoLegal | null {
  let l = TABELAS[rito][ato];
  // JECRIM: o que a Lei 9.099 não regula segue o CPP
  if (!l && rito === "jecrim") l = PENAL[ato];
  if (!l) return null;
  if (rito === "penal" && (ato === "razoes_apelacao" || ato === "contrarrazoes") && ehContravencao(texto)) {
    l = { ...l, dias: 3, nome: `${l.nome} (contravenção)`, fundamento: "CPP art. 600 (contravenção penal)" };
  }
  return { ...l, contagem: ritoCorrido(rito) ? "corridos" : "uteis" };
}

/**
 * Corre durante a suspensão de 20/12 a 20/01 (CPP art. 798-A): processo com réu preso, Lei Maria da Penha
 * (11.340/2006) ou medida urgente. Só pelo texto da publicação (sinais explícitos).
 */
export function correNoRecessoPenal(texto?: string | null): boolean {
  const t = norm(texto);
  return /\b(reu|re|acusad[oa]|denunciad[oa]|apenad[oa]|paciente|custodiad[oa]|sentenciad[oa])\b[^.;]{0,40}\bpres[oa]s?\b/.test(t)
    || /\b(reus?|acusados?) pres[oa]s?\b/.test(t)
    || /\bpris[aã]o preventiva\b[^.;]{0,30}\b(mantid|decretad|mantenho|decreto)/.test(t)
    || /maria da penha|11\.340|medidas? protetivas?/.test(t);
}

/** Texto curto das regras para o prompt da IA (o número final sai da tabela). */
export const RESUMO_PRAZOS_PROMPT = `Prazos legais por rito (use quando a decisão não fixar outro):
  CÍVEL/CPC (dias úteis): contestação 15; réplica 15; manifestação sem prazo fixado 5 (art. 218 §3º); apelação 15;
  contrarrazões 15; agravo de instrumento 15; agravo interno 15; embargos de declaração 5; REsp/RE 15; impugnação ao
  cumprimento 15; pagamento art. 523 15; embargos à execução 15. Juizado cível: recurso inominado 10; ED 5.
  TRABALHISTA/CLT (dias úteis; CPC só onde a CLT não regula): recurso ordinário 8; recurso de revista 8; agravo de
  instrumento 8; agravo de petição 8; contrarrazões 8; embargos de declaração 5; embargos à execução 5; cálculos 8.
  PENAL/CPP (dias CORRIDOS): apelação 5 para interpor (art. 593); razões 8 e contrarrazões 8 (art. 600; contravenção 3);
  recurso em sentido estrito 5 (razões e contrarrazões 2); embargos de declaração 2 (arts. 382 e 619); embargos
  infringentes 10; agravo em execução 5; resposta à acusação 10; memoriais 5. JECRIM: apelação 10 já com razões; ED 5.
  ECA (dias corridos): recursos 10; ED 5.`;

/** Aviso exibido em "Como contamos" quando a tabela fixa corrigiu o número ou a contagem lidos pela IA. */
export function avisoPrazoTabela(
  t: { dias_ia: number | null; contagem_ia: "uteis" | "corridos" | null } | null | undefined,
  dias: number | null, contagem: "uteis" | "corridos" | null, fundamento: string | null,
): string | null {
  if (!t || !dias) return null;
  const c = (x: "uteis" | "corridos" | null) => (x === "corridos" ? "corridos" : "úteis");
  const antes = t.dias_ia ? `${t.dias_ia} dias ${c(t.contagem_ia)}` : "outro prazo";
  return `Prazo legal pela tabela do rito: ${dias} dias ${c(contagem)}${fundamento ? ` (${fundamento})` : ""}. A leitura automática tinha indicado ${antes}.`;
}
