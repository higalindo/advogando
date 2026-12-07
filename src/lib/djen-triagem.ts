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
 * NUNCA esconder prazo vivo. Só é arquivado o vencimento INEQUÍVOCO; qualquer dúvida segue o fluxo normal:
 *  - "vencido" é medido contra o dia em que a publicação ENTROU (created_at, em Brasília), não contra o dia em que a
 *    IA leu: o que venceu entre a captura e a leitura aparece e alerta, como na captura diária;
 *  - folga: só arquiva depois de FOLGA_VENCIDO_UTEIS dias úteis completos do vencimento (feriado municipal ou
 *    suspensão de expediente de uma vara, que o motor não conhece, só podem empurrar a data para a frente);
 *  - início do prazo que pode depender de outro ato (citação, intimação pessoal, ciência no portal, juntada,
 *    audiência): o prazo pode nem ter começado; não arquiva;
 *  - conta com dúvida (confiança baixa, dobro afastado ou incerto, feriados por regra, réu preso), mais de um prazo
 *    no texto, audiência ou outra data ainda por vir: não arquiva (ver duvidasDoVencimento).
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
  /** Dúvidas sobre o vencimento (duvidasDoVencimento). Qualquer uma impede o arquivamento. */
  duvidas?: readonly DuvidaTriagem[];
};

/** Só é "vencido sem dúvida" o prazo com MAIS do que estes dias úteis passados desde a data fatal. */
export const FOLGA_VENCIDO_UTEIS = 3;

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
  | { arquivar: true; motivo: "prazo_vencido"; dataFim: string }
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
  if (duvidas.length) return { arquivar: false, motivo: "duvida" };
  if (e.uteisDesdeVencimento !== undefined) {
    const u = e.uteisDesdeVencimento;
    if (typeof u !== "number" || !Number.isFinite(u)) return { arquivar: false, motivo: "duvida" };
    if (u <= FOLGA_VENCIDO_UTEIS) return { arquivar: false, motivo: "vencido_ha_pouco" };
  }
  return { arquivar: true, motivo: "prazo_vencido", dataFim: fim };
}

// ---------------------------------------------------------------------
// Dúvidas sobre o vencimento: com qualquer uma, a publicação segue o fluxo normal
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
  /** Penal com réu preso: a conta corre no recesso; se a detecção errou, o prazo estava suspenso. */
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
  | "mais_de_um_prazo";

/** Dúvidas que significam "o prazo pode nem ter começado a contar". */
export const DUVIDAS_DE_INICIO: ReadonlySet<DuvidaTriagem> = new Set<DuvidaTriagem>(["citacao", "intimacao_pessoal", "inicio_depende_de_ato"]);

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
 * Tudo o que torna o "já venceu" incerto. Lista vazia = pode arquivar se a data fatal já passou com folga.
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
  if (dias.size > 1) out.add("mais_de_um_prazo");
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
  /** Quando a triagem decidiu (ISO). */
  em: string;
};

export function montarTriagem(d: { dataFim: string; dataInicio?: string | null; prazoDias?: number | null; contagem?: string | null; emDobro?: boolean; capturadaEm?: string | null; em: string }): TriagemGravada {
  return {
    motivo: "prazo_vencido", data_fim: d.dataFim, data_inicio: dia(d.dataInicio),
    prazo_dias: typeof d.prazoDias === "number" && Number.isFinite(d.prazoDias) ? d.prazoDias : null,
    contagem: d.contagem ?? null, em_dobro: !!d.emDobro, capturada_em: dia(d.capturadaEm), em: d.em,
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
    em_dobro: t.em_dobro === true, capturada_em: dia(t.capturada_em), em: typeof t.em === "string" ? t.em : "",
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
