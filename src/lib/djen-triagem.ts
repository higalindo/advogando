/**
 * Triagem da PRIMEIRA CAPTURA de uma OAB (carga inicial dos últimos 30 dias, inclusive a busca do cadastro,
 * a do início do teste e o "Começar do zero").
 *
 * Regra do produto: quem acabou de entrar não deve receber, como pendência, publicação cujo prazo JÁ VENCEU.
 *  - Publicação da primeira captura com prazo calculado já vencido (data fatal anterior a hoje, em Brasília):
 *    vai direto para "Lidas". Não vira prazo sugerido, não entra na Agenda (nem no modo automático), não cria
 *    tarefa e não gera aviso. A data fatal fica guardada em publications.ai_json.triagem para a tela explicar.
 *  - Prazo ainda correndo (fatal hoje ou no futuro) ou que ainda não começou a contar: fluxo normal
 *    (modo automático agenda sozinho; modo manual fica "a confirmar").
 *  - Publicação sem prazo: fluxo normal.
 *  - Captura diária (incremental): NUNCA arquiva. Prazo que já chega vencido aparece e alerta, como sempre.
 *
 * Como se sabe que a publicação é da primeira captura: o sync marca a publicação na hora em que a GRAVA, quando a
 * OAB ainda está com first_backfill_done = false (src/lib/sync.ts). A marca viaja com a publicação, então não
 * importa se a IA lê antes ou depois de a carga inicial terminar, nem há quanto tempo a OAB foi cadastrada
 * ("Começar do zero" refaz a carga de uma OAB antiga). Sem coluna nova: a marca fica em publications.ai_json.
 *  - antes da leitura: ai_json = ["carga_inicial"] (lista, de propósito: o gatilho do banco que deduz a categoria
 *    de ai_json só olha objetos, então a publicação continua sem categoria até ser lida, como sempre);
 *  - depois da leitura (IA ou regras): ai_json.carga_inicial = true, junto com a leitura.
 *
 * NUNCA esconder prazo vivo. Só é arquivado o vencimento INEQUÍVOCO; na dúvida, segue o fluxo normal:
 *  - "vencido" é medido contra o dia em que a publicação ENTROU (created_at, em Brasília), não contra o dia em que a
 *    IA leu: o que venceu entre a captura e a leitura aparece e alerta, como na captura diária;
 *  - folga: só arquiva depois de FOLGA_VENCIDO_UTEIS dias úteis completos do vencimento (feriado municipal ou
 *    suspensão de expediente de uma vara, que o motor não conhece, só podem empurrar a data para a frente);
 *  - início do prazo que pode depender de outro ato (citação, intimação pessoal, ciência no portal, juntada,
 *    audiência): o prazo pode nem ter começado; não arquiva;
 *  - texto que fala em suspensão de prazo, audiência ou outra data ainda por vir: não arquiva;
 *  - conta com dúvida que só muda o TAMANHO do prazo (ver folgaExigida): arquiva quando o prazo estaria vencido mesmo
 *    na pior hipótese, com FOLGA_DUVIDA_UTEIS dias úteis de sobra:
 *      . confiança baixa, aviso do cálculo (feriados por regra): mais de 5 dias úteis do vencimento;
 *      . réu preso: mais de 5 dias úteis do vencimento, e SÓ quando a contagem não encosta em 20/12 a 20/01. Se
 *        encosta e a detecção de réu preso errou, o prazo estava suspenso e recomeça em 21/01: não arquiva;
 *      . dobro afastado ou incerto: vencido mesmo contando o prazo em dobro, mais os 5 dias úteis;
 *      . mais de um prazo no texto: vencido mesmo pelo maior prazo em dias citado, mais os 5 dias úteis. Se o texto
 *        indica prazos SUCESSIVOS (um começa quando o outro termina: "em seguida", "após", "sucessivamente"), o
 *        vencimento real pode ser a soma deles: não arquiva;
 *    sem os dados para fazer essa conta (dias do prazo, maior prazo citado, dias úteis desde o vencimento): não arquiva.
 *
 * Funções puras (sem banco, sem rede, sem relógio, sem import): testadas em tests/djen-triagem.test.ts.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dia = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.slice(0, 10) : "";
  return ISO.test(s) ? s : null;
};
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Data (AAAA-MM-DD) de um instante no fuso de Brasília. É o "hoje" que a triagem compara com a data fatal. */
export function hojeEmBrasilia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}

export type EntradaTriagem = {
  /** Hoje em Brasília (AAAA-MM-DD). */
  hoje: string;
  /** A publicação veio da primeira captura da OAB (marca gravada pelo sync). */
  primeiraCaptura: boolean;
  /** Data fatal calculada pelo motor (AAAA-MM-DD). Sem prazo calculado: null. */
  dataFim: string | null | undefined;
  /**
   * Primeiro dia da contagem (AAAA-MM-DD). Depois de hoje = o prazo ainda não começou a contar.
   * Sem a data, a decisão olha só a data fatal.
   */
  dataInicio?: string | null;
  /**
   * O início do prazo depende de um ato que ainda não aconteceu (intimação pessoal, leitura no portal do
   * tribunal). Quando verdadeiro, o prazo nunca é dado como vencido.
   */
  aguardaInicio?: boolean;
  /**
   * Dia (AAAA-MM-DD, Brasília) em que a publicação foi capturada. O vencimento é medido contra o MENOR entre este
   * dia e hoje: o que estava em aberto quando entrou nunca é arquivado, mesmo que a leitura atrase.
   * Não informado (undefined): vale hoje. Informado e inválido (null, texto estranho): dúvida, não arquiva.
   */
  capturadaEm?: string | null;
  /**
   * Dias úteis do calendário forense entre a data fatal (exclusive) e o dia de referência (inclusive). Informado:
   * só arquiva com mais de FOLGA_VENCIDO_UTEIS; valor inválido = dúvida, não arquiva. Não informado: sem folga.
   */
  uteisDesdeVencimento?: number | null;
  /**
   * Dúvidas sobre o vencimento (duvidasDoVencimento). As de início, suspensão e datas por vir impedem sempre; as
   * demais são toleradas quando o prazo venceu há mais do que folgaExigida dias úteis.
   */
  duvidas?: readonly DuvidaTriagem[];
  /**
   * Dias do prazo usados na conta, SEM dobrar, na unidade da contagem (úteis ou corridos). Com dúvida presente e sem
   * este número, não arquiva.
   */
  prazoDias?: number | null;
  /** A conta foi feita em dobro (o motor aplicou o dobro). */
  dobroAplicado?: boolean;
  /** Maior prazo em dias citado no texto (diasCitados de ai-guard.ts). Necessário para tolerar "mais_de_um_prazo". */
  maiorPrazoCitado?: number | null;
};

/** Só é "vencido sem dúvida" o prazo com MAIS do que estes dias úteis passados desde a data fatal. */
export const FOLGA_VENCIDO_UTEIS = 3;
/** Com dúvida tolerável, a folga sobe: MAIS do que estes dias úteis, além da folga adicional de cada dúvida. */
export const FOLGA_DUVIDA_UTEIS = 5;

export type MotivoFluxo = "nao_e_primeira_captura" | "sem_prazo" | "ainda_nao_comecou" | "em_aberto" | "duvida" | "vencido_ha_pouco";

/** Dia contra o qual o vencimento é medido: o menor entre hoje e o dia da captura (null = sem dia confiável). */
export function diaDeReferencia(hoje: string, capturadaEm?: string | null): string | null {
  const h = dia(hoje);
  if (!h) return null;
  if (capturadaEm === undefined) return h;
  const c = dia(capturadaEm);
  if (!c) return null;
  return c < h ? c : h;
}
export type DecisaoTriagem =
  /** Vai direto para "Lidas": sem prazo sugerido, sem agenda, sem tarefa, sem aviso. */
  | {
      arquivar: true; motivo: "prazo_vencido"; dataFim: string;
      /** Dúvidas que existiam e foram toleradas pela folga maior (só aparece quando houve alguma). */
      duvidasToleradas?: DuvidaTriagem[];
      /** Folga exigida, em dias úteis, quando houve dúvida tolerada (o prazo venceu há MAIS do que isto). */
      folgaExigida?: number;
    }
  /** Segue o fluxo de sempre. */
  | { arquivar: false; motivo: MotivoFluxo };

/** Decide o destino de uma publicação recém-lida. Só a primeira captura com prazo já vencido é arquivada. */
export function triarPublicacao(e: EntradaTriagem): DecisaoTriagem {
  if (!e.primeiraCaptura) return { arquivar: false, motivo: "nao_e_primeira_captura" };
  const fim = dia(e.dataFim);
  if (!fim) return { arquivar: false, motivo: "sem_prazo" };
  // Sem "hoje" confiável não se arquiva nada: na dúvida, a publicação aparece.
  if (!dia(e.hoje)) return { arquivar: false, motivo: "em_aberto" };
  // Vencido é o que já estava vencido quando a publicação ENTROU (ou hoje, o que for menor).
  const ref = diaDeReferencia(e.hoje, e.capturadaEm);
  if (!ref) return { arquivar: false, motivo: "duvida" };
  const duvidas = e.duvidas ?? [];
  const inicio = dia(e.dataInicio);
  if (e.aguardaInicio || (inicio !== null && inicio > ref) || duvidas.some((d) => DUVIDAS_DE_INICIO.has(d))) {
    return { arquivar: false, motivo: "ainda_nao_comecou" };
  }
  // Vence no dia ainda dá tempo: só é vencido o que tem data fatal ANTERIOR ao dia de referência.
  if (fim >= ref) return { arquivar: false, motivo: "em_aberto" };
  if (duvidas.length) {
    // Com dúvida, só arquiva o que estaria vencido mesmo na pior hipótese, e só com a conta de dias úteis em mãos.
    const folga = folgaExigida({
      duvidas, prazoDias: e.prazoDias, dobroAplicado: e.dobroAplicado, maiorPrazoCitado: e.maiorPrazoCitado, dataInicio: e.dataInicio, dataFim: fim,
    });
    const u = e.uteisDesdeVencimento;
    if (folga === null || typeof u !== "number" || !Number.isFinite(u) || u <= folga) return { arquivar: false, motivo: "duvida" };
    return { arquivar: true, motivo: "prazo_vencido", dataFim: fim, duvidasToleradas: [...new Set(duvidas)], folgaExigida: folga };
  }
  if (e.uteisDesdeVencimento !== undefined) {
    const u = e.uteisDesdeVencimento;
    if (typeof u !== "number" || !Number.isFinite(u)) return { arquivar: false, motivo: "duvida" };
    if (u <= FOLGA_VENCIDO_UTEIS) return { arquivar: false, motivo: "vencido_ha_pouco" };
  }
  return { arquivar: true, motivo: "prazo_vencido", dataFim: fim };
}

/**
 * A contagem (do primeiro dia contado à data fatal, inclusive) encosta na suspensão de 20/12 a 20/01?
 * `null` = sem as duas datas válidas e em ordem (não dá para saber; quem chama trata como "encosta").
 */
export function contagemTocaRecesso(dataInicio: unknown, dataFim: unknown): boolean | null {
  const de = dia(dataInicio), ate = dia(dataFim);
  if (!de || !ate || de > ate) return null;
  const ano = (y: number) => String(y).padStart(4, "0");
  for (let y = Number(de.slice(0, 4)) - 1; y <= Number(ate.slice(0, 4)); y++) {
    if (y < 0) continue;
    if (de <= `${ano(y + 1)}-01-20` && ate >= `${ano(y)}-12-20`) return true;
  }
  return false;
}

const inteiroPositivo = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.ceil(v) : null);

/**
 * Folga, em dias úteis, que o vencimento precisa ter para ser arquivado COM as dúvidas informadas: o prazo tem de
 * ter vencido há MAIS do que o número devolvido. `null` = não arquiva (dúvida que impede sempre, dúvida desconhecida
 * ou falta de dado para a conta). Lista vazia: FOLGA_VENCIDO_UTEIS.
 *
 * A conta é a da PIOR HIPÓTESE: o maior prazo que as dúvidas admitem, menos o prazo que a conta usou, mais
 * FOLGA_DUVIDA_UTEIS.
 *  - confianca, aviso_calculo: só os FOLGA_DUVIDA_UTEIS;
 *  - reu_preso: só os FOLGA_DUVIDA_UTEIS, desde que a contagem (do início à data fatal) NÃO encoste na suspensão de
 *    20/12 a 20/01. Fora desse período a conta é a mesma com ou sem réu preso. Encostando, a dúvida deixa de ser de
 *    tamanho: se a detecção errou, o prazo ficou suspenso e recomeça em 21/01, e folga nenhuma em dias úteis cobre
 *    isso com segurança. Então impede (também quando faltam as datas para conferir);
 *  - dobro com a conta simples: o prazo pode ser o dobro, folga adicional = dias do prazo. Com a conta já em dobro,
 *    a dúvida é o inverso (o prazo real seria menor): sem folga adicional;
 *  - mais_de_um_prazo: o prazo pode ser o maior citado, folga adicional = maior citado - prazo usado (mínimo 0);
 *  - juntas: a pior hipótese é o MAIOR prazo citado contado EM DOBRO. Isso nunca dá menos do que a soma das duas
 *    folgas adicionais (dá mais quando o maior prazo citado é diferente do usado). Vale também para a conta feita
 *    em dobro com mais de um prazo no texto: o maior prazo citado entra em dobro.
 * Prazo em dias corridos: cada dia corrido de diferença é exigido como um dia ÚTIL de folga. É mais rigoroso do
 * que o necessário (N dias corridos nunca passam de N dias úteis), de propósito: erra para o lado de mostrar.
 */
export function folgaExigida(
  e: Pick<EntradaTriagem, "duvidas" | "prazoDias" | "dobroAplicado" | "maiorPrazoCitado"> & Partial<Pick<EntradaTriagem, "dataInicio" | "dataFim">>,
): number | null {
  const duvidas = e.duvidas ?? [];
  if (!duvidas.length) return FOLGA_VENCIDO_UTEIS;
  if (duvidas.some((d) => !DUVIDAS_TOLERAVEIS.has(d))) return null;
  if (duvidas.includes("reu_preso") && contagemTocaRecesso(e.dataInicio, e.dataFim) !== false) return null;
  const prazo = inteiroPositivo(e.prazoDias);
  if (prazo === null) return null;
  let maior = prazo;
  if (duvidas.includes("mais_de_um_prazo")) {
    const citado = inteiroPositivo(e.maiorPrazoCitado);
    if (citado === null) return null;
    maior = Math.max(prazo, citado);
  }
  const usado = prazo * (e.dobroAplicado ? 2 : 1);
  const pior = maior * (e.dobroAplicado || duvidas.includes("dobro") ? 2 : 1);
  return Math.max(0, pior - usado) + FOLGA_DUVIDA_UTEIS;
}

// ---------------------------------------------------------------------
// Dúvidas sobre o vencimento: as de início, suspensão e datas por vir impedem sempre; as demais pedem folga maior
// ---------------------------------------------------------------------

export type DuvidaTriagem =
  /** A conferência do número de dias contra o texto não deu "alta". */
  | "confianca"
  /** Citação: o prazo corre da juntada do AR/mandado, da audiência do art. 334 etc., não desta publicação. */
  | "citacao"
  /** Prazo de quem tem intimação pessoal (Fazenda, INSS, MP, Defensoria: CPC 180, 183 e 186). */
  | "intimacao_pessoal"
  /** O texto liga o início do prazo a outro ato (juntada, ciência, leitura no portal, audiência, trânsito). */
  | "inicio_depende_de_ato"
  /** Dobro lido e afastado pela regra, ou dobro com aviso: a conta simples pode estar errada. */
  | "dobro"
  /**
   * Penal com réu preso: a conta corre no recesso; se a detecção errou, o prazo estava suspenso. Só é tolerada
   * quando a contagem não encosta em 20/12 a 20/01 (folgaExigida).
   */
  | "reu_preso"
  /** O cálculo saiu com aviso que pede conferência (feriados calculados por regra etc.). */
  | "aviso_calculo"
  /** O texto fala em suspensão, sobrestamento ou interrupção de prazo. */
  | "prazo_suspenso"
  /** Audiência ou sessão marcada para o dia de referência ou depois. */
  | "audiencia_futura"
  /** Outra data ainda por vir no texto ou na leitura (perícia, leilão, vencimento). */
  | "data_futura"
  /** O texto cita mais de um prazo em dias: a leitura devolve só um. */
  | "mais_de_um_prazo"
  /**
   * Mais de um prazo em dias E sinal de que são sucessivos ("em seguida", "após", "sucessivamente"): o segundo começa
   * quando o primeiro termina, o vencimento real pode ser a SOMA. Impede sempre.
   */
  | "prazos_sucessivos";

/** Dúvidas que significam "o prazo pode nem ter começado a contar". */
export const DUVIDAS_DE_INICIO: ReadonlySet<DuvidaTriagem> = new Set<DuvidaTriagem>(["citacao", "intimacao_pessoal", "inicio_depende_de_ato"]);

/**
 * Dúvidas que só mudam o TAMANHO do prazo: toleradas quando o vencimento tem a folga de folgaExigida.
 * Todas as outras (início que depende de outro ato, prazo suspenso, prazos sucessivos, audiência ou data por vir)
 * impedem sempre. "reu_preso" só é de tamanho quando a contagem não encosta em 20/12 a 20/01: folgaExigida confere.
 */
export const DUVIDAS_TOLERAVEIS: ReadonlySet<DuvidaTriagem> = new Set<DuvidaTriagem>(["confianca", "aviso_calculo", "reu_preso", "dobro", "mais_de_um_prazo"]);

/** Minúsculas, sem acento e com espaços simples. */
const plano = (s: unknown) => (typeof s === "string" ? s : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");

/** Atos cujo prazo corre da citação (juntada do AR/mandado, audiência de conciliação), não da publicação. */
const ATOS_DA_CITACAO = new Set(["contestacao", "resposta_acusacao", "embargos_execucao", "embargos_monitorios", "pagamento_execucao"]);
const DOBRO_INTIMACAO_PESSOAL = new Set(["fazenda", "inss", "mp", "defensoria"]);

const INICIO_POR_OUTRO_ATO: RegExp[] = [
  /\b(a contar|contad[oa]s?|a partir|apos|depois|da data|a fluir|fluira|correra|comeca(ra)? a correr|tera inicio) (d[aeo]s? |a |o |com a |com o )?(sua |respectiva |efetiva |referida |data da |data de |data do )?(juntada|ciencia|leitura|audiencia|transito|citacao|consulta|carga|vista|retirada|apresentacao|entrega|deposito|cumprimento|termino|decurso|vencimento|notificacao|recebimento|devolucao|sessao|pericia|laudo|habilitacao|homologacao|comprovacao|resposta|julgamento|abertura|lavratura|expedicao|levantamento|liberacao|disponibilizacao do laudo)/,
  /\b(apos|com|da|desde) a juntada\b/,
  /\b(portal eletronico|ciencia no portal|consulta eletronica|leitura (da intimacao )?no portal|intimac\w+ (via|pelo|por meio do|no) (portal|sistema)|domicilio (judicial )?eletronico|dje?n? nao (dispensa|substitui))\b/,
  /\bvista (pessoal|dos autos)\b|\bcarga dos autos\b/,
];
const INTIMACAO_PESSOAL = /\bintimac\w+ pessoa(l|is)\b|\bpessoalmente\b|\bart(igo)?s?\.? ?(180|183|186)\b/;
const CITACAO_NO_ATO = /\bcit(acao|e-se|em-se|ar)\b/;
const PRAZO_SUSPENSO = /\bprazos?\b[^.]{0,80}\b(suspens|sobrest|interromp|devolv|restitu)|\b(suspens|sobrest|interromp|devolu|restitui)\w*\b[^.]{0,80}\bprazos?\b/;

/**
 * Sinal de prazos SUCESSIVOS: palavra de sequência seguida, em até 200 caracteres, de um prazo em dias ("Em seguida,
 * especifiquem as provas em 10 dias"; "Após, diga o réu em 5 dias"), ou "sucessivo/sucessivamente" em qualquer ponto.
 * "Após, conclusos." sozinho não casa (não há prazo depois). Só é olhado quando o texto cita mais de um prazo.
 */
const PRAZOS_SUCESSIVOS = /\bsucessiv|\b(em seguida|na sequencia|ato continuo|a seguir|apos|depois|posteriormente|subsequente\w*|decorrid[oa]s?|find[oa]s?|escoad[oa]s?|esgotad[oa]s?|transcorrid[oa]s?|vencid[oa]s?|ultrapassad[oa]s?|superad[oa]s?|cumprid[oa]s?|feito isso|com ou sem)\b.{0,200}?\b(\d{1,3} ?(\([^)]{0,40}\) ?)?|[a-z]+ (e [a-z]+ )?)dias?\b/;

export type SinaisVencimento = {
  /** Dia de referência da triagem (diaDeReferencia). Sem ele, datas futuras não são conferidas. */
  ref: string | null;
  /** Conferência do prazo lido (ai.prazo_confianca). */
  confianca?: "alta" | "baixa" | null;
  texto?: string | null;
  trechoPrazo?: string | null;
  providencia?: string | null;
  tipoComunicacao?: string | null;
  categoriaFina?: string | null;
  ato?: string | null;
  prazoAto?: string | null;
  /** A IA leu "em dobro" e para quem. */
  dobroLido?: boolean;
  dobroMotivo?: string | null;
  /** O motor aplicou o dobro na conta. */
  dobroAplicado?: boolean;
  /** Aviso da regra do dobro (afastado ou condicionado). */
  avisoDobro?: string | null;
  reuPreso?: boolean;
  /** Algum aviso do cálculo pede conferência humana (os mesmos que impedem o agendamento automático). */
  avisoBloqueante?: boolean;
  audiencia?: { data?: string | null; cancelada?: boolean | null } | null;
  /** Datas lidas pela IA (AAAA-MM-DD ou "AAAA-MM-DD HH:mm"). */
  datasCitadas?: readonly string[] | null;
  /** Datas achadas no texto pelo motor (AAAA-MM-DD). */
  datasDoTexto?: readonly string[] | null;
  /** Números de dias citados no texto (diasCitados de ai-guard.ts). */
  diasNoTexto?: readonly number[] | null;
};

/**
 * Tudo o que torna o "já venceu" incerto. Lista vazia = pode arquivar se a data fatal já passou com folga;
 * com dúvidas, triarPublicacao decide quais impedem e quais só pedem folga maior (folgaExigida).
 * Erra para o lado seguro: falso positivo aqui só faz a publicação aparecer como prazo a conferir.
 */
export function duvidasDoVencimento(s: SinaisVencimento): DuvidaTriagem[] {
  const out = new Set<DuvidaTriagem>();
  if (s.confianca !== "alta") out.add("confianca");

  const texto = plano(`${s.texto ?? ""} ${s.trechoPrazo ?? ""} ${s.providencia ?? ""}`).slice(0, 40_000);
  if (plano(s.tipoComunicacao).startsWith("cita") || s.categoriaFina === "citacao" || CITACAO_NO_ATO.test(plano(s.ato))
    || (!!s.prazoAto && ATOS_DA_CITACAO.has(s.prazoAto))) out.add("citacao");
  if ((!!s.dobroMotivo && DOBRO_INTIMACAO_PESSOAL.has(s.dobroMotivo)) || INTIMACAO_PESSOAL.test(texto)) out.add("intimacao_pessoal");
  if (INICIO_POR_OUTRO_ATO.some((r) => r.test(texto))) out.add("inicio_depende_de_ato");
  if (PRAZO_SUSPENSO.test(texto)) out.add("prazo_suspenso");

  if (s.avisoDobro || (s.dobroLido && !s.dobroAplicado)) out.add("dobro");
  if (s.reuPreso) out.add("reu_preso");
  if (s.avisoBloqueante) out.add("aviso_calculo");

  const ref = dia(s.ref);
  if (ref) {
    const aud = dia(s.audiencia?.data);
    if (aud && aud >= ref && s.audiencia?.cancelada !== true) out.add("audiencia_futura");
    const datas = [...(s.datasCitadas ?? []), ...(s.datasDoTexto ?? [])].map(dia);
    if (datas.some((d) => d !== null && d >= ref)) out.add("data_futura");
  } else if (s.audiencia?.data || s.datasCitadas?.length || s.datasDoTexto?.length) {
    out.add("data_futura"); // sem dia de referência não dá para saber se a data já passou
  }
  const dias = new Set((s.diasNoTexto ?? []).filter((n) => Number.isFinite(n) && n > 0));
  if (dias.size > 1) {
    out.add("mais_de_um_prazo");
    // Sucessivos: o segundo prazo começa quando o primeiro termina; o maior prazo citado não é a pior hipótese
    if (PRAZOS_SUCESSIVOS.test(texto)) out.add("prazos_sucessivos");
  }
  return [...out];
}

/** Audiência ou sessão com data já passada: não vira compromisso sugerido nem entra na agenda. */
export function compromissoJaPassou(data: string | null | undefined, hoje: string): boolean {
  const d = dia(data), h = dia(hoje);
  return !!d && !!h && d < h;
}

// ---------------------------------------------------------------------
// Marcas gravadas em publications.ai_json
// ---------------------------------------------------------------------

/** Chave em ai_json que marca a publicação da primeira captura (gravada pelo sync ao inserir). */
export const MARCA_CARGA_INICIAL = "carga_inicial";
/**
 * Chave em offices.onboarding com o instante (ISO) do último aviso "primeira busca concluída". É a trava do aviso
 * (atualização condicional) e o piso da contagem do aviso seguinte. Nunca fica em dado de publicação.
 */
export const CHAVE_AVISO_CARGA = "carga_inicial_aviso_em";

/**
 * Caminho (PostgREST) de ai_json.triagem. `.is(FILTRO_SEM_TRIAGEM, null)` deixa de fora as publicações que a triagem
 * arquivou; ai_json nulo, em lista ou sem a chave continua entrando.
 */
export const FILTRO_SEM_TRIAGEM = "ai_json->triagem";

/** ai_json de uma publicação recém-gravada na primeira captura, antes da leitura (lista: ver o topo do arquivo). */
export const aiJsonDaCargaInicial = (): string[] => [MARCA_CARGA_INICIAL];

/** A publicação veio da primeira captura? (lê a marca em ai_json, antes ou depois da leitura) */
export function ehCargaInicial(aiJson: unknown): boolean {
  if (Array.isArray(aiJson)) return aiJson.includes(MARCA_CARGA_INICIAL);
  return obj(aiJson)?.[MARCA_CARGA_INICIAL] === true;
}

/** Marcas da triagem que a leitura (IA ou regras) grava junto ao montar o ai_json definitivo. */
export function marcasDaCarga(aiJson: unknown): Record<string, unknown> {
  return ehCargaInicial(aiJson) ? { [MARCA_CARGA_INICIAL]: true } : {};
}

/** O que fica em ai_json.triagem quando a publicação é arquivada como lida pela triagem. */
export type TriagemGravada = {
  motivo: "prazo_vencido";
  /** Data fatal calculada (AAAA-MM-DD). */
  data_fim: string;
  data_inicio?: string | null;
  prazo_dias?: number | null;
  contagem?: string | null;
  em_dobro?: boolean;
  /** Dia (Brasília) em que a publicação entrou: o vencimento foi medido contra ele. */
  capturada_em?: string | null;
  /** Dúvidas sobre a conta que existiam e foram toleradas pela folga maior (ausente = não havia nenhuma). */
  duvidas_toleradas?: DuvidaTriagem[];
  /** Folga exigida em dias úteis quando houve dúvida tolerada. */
  folga_uteis?: number;
  /** Dias úteis entre a data fatal e o dia da captura, quando houve dúvida tolerada. */
  uteis_vencido?: number;
  /** Quando a triagem decidiu (ISO). */
  em: string;
};

const listaDeDuvidas = (v: unknown): DuvidaTriagem[] =>
  (Array.isArray(v) ? [...new Set(v.filter((d): d is DuvidaTriagem => typeof d === "string" && DUVIDAS_TOLERAVEIS.has(d as DuvidaTriagem)))] : []);
const numeroOuNada = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
/** Campos das dúvidas toleradas: só entram quando houve alguma (a triagem sem dúvida fica como sempre foi). */
function camposDeDuvida(duvidas: unknown, folga: unknown, uteis: unknown): Partial<TriagemGravada> {
  const lista = listaDeDuvidas(duvidas);
  if (!lista.length) return {};
  const f = numeroOuNada(folga), u = numeroOuNada(uteis);
  return { duvidas_toleradas: lista, ...(f !== undefined ? { folga_uteis: f } : {}), ...(u !== undefined ? { uteis_vencido: u } : {}) };
}

export function montarTriagem(d: {
  dataFim: string; dataInicio?: string | null; prazoDias?: number | null; contagem?: string | null; emDobro?: boolean; capturadaEm?: string | null; em: string;
  duvidasToleradas?: readonly DuvidaTriagem[] | null; folgaExigida?: number | null; uteisDesdeVencimento?: number | null;
}): TriagemGravada {
  return {
    motivo: "prazo_vencido", data_fim: d.dataFim, data_inicio: dia(d.dataInicio),
    prazo_dias: typeof d.prazoDias === "number" && Number.isFinite(d.prazoDias) ? d.prazoDias : null,
    contagem: d.contagem ?? null, em_dobro: !!d.emDobro, capturada_em: dia(d.capturadaEm),
    ...camposDeDuvida(d.duvidasToleradas, d.folgaExigida, d.uteisDesdeVencimento), em: d.em,
  };
}

/** Lê ai_json.triagem com segurança (aceita o ai_json inteiro ou só o valor de `triagem`). */
export function lerTriagem(v: unknown): TriagemGravada | null {
  const raiz = obj(v);
  const t = raiz && "triagem" in raiz ? obj(raiz.triagem) : raiz;
  if (!t || t.motivo !== "prazo_vencido") return null;
  const fim = dia(t.data_fim);
  if (!fim) return null;
  return {
    motivo: "prazo_vencido", data_fim: fim, data_inicio: dia(t.data_inicio),
    prazo_dias: typeof t.prazo_dias === "number" ? t.prazo_dias : null,
    contagem: typeof t.contagem === "string" ? t.contagem : null,
    em_dobro: t.em_dobro === true, capturada_em: dia(t.capturada_em),
    ...camposDeDuvida(t.duvidas_toleradas, t.folga_uteis, t.uteis_vencido), em: typeof t.em === "string" ? t.em : "",
  };
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Aviso curto da publicação arquivada pela triagem (detalhe e lista "Lidas").
 * `aindaLida` = a publicação continua em "Lidas"; se a pessoa reabriu, o texto só informa o vencimento.
 */
export function textoAvisoTriagem(t: Pick<TriagemGravada, "data_fim">, aindaLida = true): string {
  const base = `Prazo já vencido quando você entrou (venceu em ${dmy(t.data_fim)}).`;
  return aindaLida ? `${base} Arquivada como lida automaticamente.` : base;
}

const ROTULO_DUVIDA: Partial<Record<DuvidaTriagem, string>> = {
  confianca: "a leitura do prazo não pôde ser conferida com segurança no texto",
  aviso_calculo: "a conta saiu com aviso para conferir (feriados, por exemplo)",
  reu_preso: "a leitura indicou réu preso",
  dobro: "o prazo em dobro era incerto",
  mais_de_um_prazo: "o texto cita mais de um prazo em dias",
};

/**
 * Frase do cartão de triagem para a publicação arquivada APESAR de dúvida na conta: diz qual era a dúvida e que o
 * prazo estaria vencido mesmo na pior hipótese. Sem dúvida tolerada: null (o cartão fica como sempre foi).
 */
export function textoDuvidasToleradas(t: Pick<TriagemGravada, "duvidas_toleradas">): string | null {
  const rotulos = (t.duvidas_toleradas ?? []).map((d) => ROTULO_DUVIDA[d]).filter((r): r is string => !!r);
  if (!rotulos.length) return null;
  const lista = rotulos.length === 1 ? rotulos[0] : `${rotulos.slice(0, -1).join("; ")}; e ${rotulos[rotulos.length - 1]}`;
  const pior: string[] = [];
  if (t.duvidas_toleradas?.includes("dobro")) pior.push("contado em dobro");
  if (t.duvidas_toleradas?.includes("mais_de_um_prazo")) pior.push("pelo maior prazo citado");
  return `Havia dúvida na conta: ${lista}. Mesmo assim${pior.length ? `, ${pior.join(" e ")},` : ""} o prazo já estaria vencido há mais de ${FOLGA_DUVIDA_UTEIS} dias úteis quando a publicação entrou. Confira se quiser ter certeza.`;
}

// ---------------------------------------------------------------------
// Resumo da primeira busca (aviso no sino, sem push)
// ---------------------------------------------------------------------

export type ResumoCarga = {
  /** Publicações trazidas na primeira busca. */
  total: number;
  /** Com prazo em aberto (a confirmar ou já na agenda). */
  emAberto: number;
  /** Com prazo já vencido, arquivadas como lidas. */
  vencidas: number;
};

const n = (v: number) => Math.max(0, Math.trunc(Number(v) || 0));
const pubs = (q: number) => (q === 1 ? "1 publicação" : `${q.toLocaleString("pt-BR")} publicações`);

/** Título e texto do aviso "primeira busca concluída". Tom informativo: nada de alarme com prazo que já passou. */
export function textoResumoCarga(r: ResumoCarga): { titulo: string; corpo: string } {
  const total = n(r.total), emAberto = Math.min(n(r.emAberto), total), vencidas = Math.min(n(r.vencidas), total);
  const titulo = total === 1
    ? "Primeira busca concluída: encontramos 1 publicação dos últimos 30 dias"
    : `Primeira busca concluída: encontramos ${total.toLocaleString("pt-BR")} publicações dos últimos 30 dias`;
  const frases: string[] = [];
  frases.push(emAberto === 0
    ? "Nenhuma tem prazo em aberto."
    : emAberto === 1 ? "1 tem prazo em aberto para você conferir." : `${emAberto.toLocaleString("pt-BR")} têm prazo em aberto para você conferir.`);
  if (vencidas > 0) {
    frases.push(vencidas === 1
      ? "1 já estava com o prazo vencido quando você entrou e foi direto para Lidas, sem alerta."
      : `${vencidas.toLocaleString("pt-BR")} já estavam com o prazo vencido quando você entrou e foram direto para Lidas, sem alerta.`);
  }
  const resto = total - emAberto - vencidas;
  if (resto > 0) frases.push(`${resto === total ? pubs(resto) : resto === 1 ? "A outra" : `As outras ${resto.toLocaleString("pt-BR")}`} ${resto === 1 ? "está" : "estão"} na caixa para você ler quando puder.`);
  return { titulo, corpo: frases.join(" ") };
}
