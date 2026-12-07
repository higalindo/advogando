/**
 * Regras da caixa de publicações (feature 2.2). Funções PURAS: sem servidor, sem banco, sem imports.
 * Usadas pela tela Escritório › Regras da caixa, pelas ações do servidor e pela execução no sync
 * (src/lib/regras-caixa-servidor.ts). Testadas em tests/regras-caixa.test.ts.
 *
 * Como uma regra funciona:
 *  - Condições: todas as preenchidas precisam valer (E). Dentro de uma condição com vários valores,
 *    basta um (OU). Ex.: tribunal TJSP ou TJRJ, E o texto contém "penhora".
 *  - Ações: atribuir responsável, aplicar etiquetas, marcar como urgente e (com confirmação explícita
 *    de quem cria a regra) mandar direto para "Sem providência".
 *  - Ordem: a primeira regra que casa decide o responsável; as etiquetas de todas as regras que casam se somam.
 *  - Segurança: "Sem providência" nunca vale para publicação com prazo sugerido ou confirmado, nem quando
 *    outra regra que casou marca urgente. Uma pessoa sempre pode devolver a publicação à caixa.
 */

export const LIMITE_REGRAS = 50;
export const LIMITE_VALORES = 20;
export const LIMITE_ETIQUETAS = 5;
export const TAM_ETIQUETA = 30;
export const TAM_TERMO = 80;
export const TAM_NOME = 80;

export type CondicoesRegra = {
  /** Siglas exatas do tribunal (TJSP, TRT2...). */
  tribunais: string[];
  /** Pedaços do nome do órgão/vara (sem diferença de acento e maiúsculas). */
  orgao_contem: string[];
  /** Termos procurados no texto da publicação. */
  termos: string[];
  /** Categorias da leitura (prazo, sentenca, decisao...). */
  categorias: string[];
  /** Pedaços do tipo do ato (tipo de comunicação, tipo de documento ou ato lido pela IA). */
  ato_contem: string[];
  /** Ids das OABs do escritório. */
  oabs: string[];
  /** Ids de clientes (pelo processo ligado à publicação). */
  clientes: string[];
  /** Ids de processos. */
  processos: string[];
};

export type AcoesRegra = {
  responsavel: string | null;
  etiquetas: string[];
  urgente: boolean;
  sem_providencia: boolean;
};

export type RegraCaixa = {
  id: string;
  nome: string;
  posicao: number;
  ativa: boolean;
  condicoes: CondicoesRegra;
  acoes: AcoesRegra;
};

/** O que a regra precisa saber da publicação. */
export type PubParaRegra = {
  tribunal?: string | null;
  orgao?: string | null;
  texto?: string | null;
  categoria?: string | null;
  tipo_comunicacao?: string | null;
  tipo_documento?: string | null;
  ai_ato?: string | null;
  oab_ids?: readonly string[] | null;
  process_id?: string | null;
  client_id?: string | null;
};

/** Momento da aplicação: na chegada (sem leitura da IA), depois da leitura, ou tudo (pendentes e teste). */
export type Fase = "entrada" | "leitura" | "todas";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/** Texto comparável: sem acento, minúsculo, espaços simples. */
export function normalizarTexto(s?: string | null): string {
  return (s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const CHAVES_COND: (keyof CondicoesRegra)[] = ["tribunais", "orgao_contem", "termos", "categorias", "ato_contem", "oabs", "clientes", "processos"];

export const condicoesVazias = (): CondicoesRegra => ({
  tribunais: [], orgao_contem: [], termos: [], categorias: [], ato_contem: [], oabs: [], clientes: [], processos: [],
});

export const acoesVazias = (): AcoesRegra => ({ responsavel: null, etiquetas: [], urgente: false, sem_providencia: false });

function listaDeTextos(v: unknown, max: number, tam: number, transformar: (s: string) => string = (s) => s): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const vistos = new Set<string>();
  for (const x of v) {
    if (typeof x !== "string") continue;
    const t = transformar(x.replace(/\s+/g, " ").trim()).slice(0, tam).trim();
    if (!t) continue;
    const k = normalizarTexto(t);
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

const listaDeIds = (v: unknown, max = LIMITE_VALORES) =>
  Array.isArray(v) ? [...new Set(v.filter(ehUuid).map((s) => s.toLowerCase()))].slice(0, max) : [];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Lê e limpa as condições (vindas do banco ou do formulário). Nunca lança. */
export function lerCondicoes(v: unknown): CondicoesRegra {
  const o = obj(v);
  return {
    tribunais: listaDeTextos(o.tribunais, LIMITE_VALORES, 12, (s) => s.toUpperCase().replace(/[^A-Z0-9-]/g, "")),
    orgao_contem: listaDeTextos(o.orgao_contem, LIMITE_VALORES, TAM_TERMO),
    termos: listaDeTextos(o.termos, LIMITE_VALORES, TAM_TERMO),
    categorias: listaDeTextos(o.categorias, LIMITE_VALORES, 30, (s) => normalizarTexto(s).replace(/[^a-z_]/g, "")),
    ato_contem: listaDeTextos(o.ato_contem, LIMITE_VALORES, TAM_TERMO),
    oabs: listaDeIds(o.oabs),
    clientes: listaDeIds(o.clientes),
    processos: listaDeIds(o.processos),
  };
}

/** Lê e limpa as ações. Nunca lança. */
export function lerAcoes(v: unknown): AcoesRegra {
  const o = obj(v);
  return {
    responsavel: ehUuid(o.responsavel) ? o.responsavel.toLowerCase() : null,
    etiquetas: listaDeTextos(o.etiquetas, LIMITE_ETIQUETAS, TAM_ETIQUETA),
    urgente: o.urgente === true,
    sem_providencia: o.sem_providencia === true,
  };
}

/** Linha da tabela inbox_rules → regra. */
export function lerRegra(row: unknown): RegraCaixa | null {
  const r = obj(row);
  if (!ehUuid(r.id)) return null;
  const pos = Number(r.position);
  return {
    id: r.id,
    nome: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, TAM_NOME) : "Regra sem nome",
    posicao: Number.isFinite(pos) ? Math.trunc(pos) : 0,
    ativa: r.active !== false,
    condicoes: lerCondicoes(r.conditions),
    acoes: lerAcoes(r.actions),
  };
}

export const semCondicao = (c: CondicoesRegra) => CHAVES_COND.every((k) => c[k].length === 0);
export const temAcao = (a: AcoesRegra) => !!a.responsavel || a.etiquetas.length > 0 || a.urgente || a.sem_providencia;

/** A regra usa o que só existe depois da leitura (categoria ou ato lido pela IA)? */
export const dependeDaLeitura = (c: CondicoesRegra) => c.categorias.length > 0 || c.ato_contem.length > 0;

/**
 * A regra roda só depois da leitura? Sim quando usa categoria/ato e também quando manda para "Sem providência":
 * na chegada ninguém leu a publicação, e arquivar sem leitura pode esconder uma intimação com prazo.
 */
export const rodaDepoisDaLeitura = (r: { condicoes: CondicoesRegra; acoes: AcoesRegra }) =>
  dependeDaLeitura(r.condicoes) || r.acoes.sem_providencia;

/**
 * A leitura terminou dizendo que não há providência? Só então "Sem providência" pode arquivar.
 * IA desligada ("skipped"), com erro, ainda na fila, "Leia e decida" ou prazo de baixa confiança: não.
 */
export function leituraSemProvidencia(p: { ai_status: string | null; categoria: string | null; ai_json?: unknown }): boolean {
  if (p.ai_status !== "done") return false;
  if (p.categoria === "leia_decida" || p.categoria === "prazo") return false;
  const j = p.ai_json && typeof p.ai_json === "object" ? (p.ai_json as Record<string, unknown>) : null;
  if (!j || j.exige_providencia !== false) return false;
  if (j.prazo_confianca === "baixa") return false;
  return true;
}

export type ErroRegra = { erro: string; campo: "nome" | "condicoes" | "acoes" | "confirmacao" };

/** Confere a regra antes de gravar. `confirmouSemProvidencia`: a pessoa marcou a caixa de confirmação. */
export function validarRegra(input: { nome: string; condicoes: CondicoesRegra; acoes: AcoesRegra; confirmouSemProvidencia?: boolean }): ErroRegra | null {
  const nome = (input.nome ?? "").replace(/\s+/g, " ").trim();
  if (!nome) return { erro: "Dê um nome à regra.", campo: "nome" };
  if (nome.length > TAM_NOME) return { erro: `O nome pode ter até ${TAM_NOME} caracteres.`, campo: "nome" };
  if (!temAcao(input.acoes)) return { erro: "Escolha ao menos uma ação: responsável, etiqueta, urgente ou sem providência.", campo: "acoes" };
  if (input.acoes.sem_providencia) {
    if (semCondicao(input.condicoes)) {
      return { erro: "Para mandar direto para \"Sem providência\", a regra precisa de ao menos uma condição. Sem condição, ela valeria para todas as publicações.", campo: "condicoes" };
    }
    if (input.acoes.urgente) return { erro: "Uma regra não pode marcar como urgente e mandar para \"Sem providência\" ao mesmo tempo.", campo: "acoes" };
    if (!input.confirmouSemProvidencia) return { erro: "Confirme que entende que essas publicações vão direto para \"Sem providência\".", campo: "confirmacao" };
  }
  return null;
}

/* ---------------- Casamento ---------------- */

const contemAlgum = (alvo: string, pedacos: string[]) => {
  if (!pedacos.length) return true;
  const t = normalizarTexto(alvo);
  if (!t) return false;
  return pedacos.some((p) => {
    const n = normalizarTexto(p);
    return !!n && t.includes(n);
  });
};

/** Termo no texto: palavra ou expressão inteira (não casa "pena" dentro de "penhora"). */
export function textoContemTermo(texto: string | null | undefined, termo: string): boolean {
  const t = normalizarTexto(texto);
  const n = normalizarTexto(termo);
  if (!t || !n) return false;
  let i = t.indexOf(n);
  const letra = /[\p{L}\p{N}]/u;
  while (i >= 0) {
    const antes = i === 0 ? "" : t[i - 1];
    const depois = t[i + n.length] ?? "";
    const iniOk = !antes || !letra.test(antes) || !letra.test(n[0]);
    const fimOk = !depois || !letra.test(depois) || !letra.test(n[n.length - 1]);
    if (iniOk && fimOk) return true;
    i = t.indexOf(n, i + 1);
  }
  return false;
}

/** A publicação atende a todas as condições preenchidas? Regra sem condição casa com tudo. */
export function regraCasa(c: CondicoesRegra, pub: PubParaRegra): boolean {
  if (c.tribunais.length) {
    const t = (pub.tribunal ?? "").trim().toUpperCase();
    if (!t || !c.tribunais.includes(t)) return false;
  }
  if (c.orgao_contem.length && !contemAlgum(pub.orgao ?? "", c.orgao_contem)) return false;
  if (c.termos.length && !c.termos.some((termo) => textoContemTermo(pub.texto, termo))) return false;
  if (c.categorias.length && !(pub.categoria && c.categorias.includes(pub.categoria))) return false;
  if (c.ato_contem.length) {
    const ato = [pub.tipo_comunicacao, pub.tipo_documento, pub.ai_ato].filter(Boolean).join(" | ");
    if (!contemAlgum(ato, c.ato_contem)) return false;
  }
  if (c.oabs.length) {
    const minhas = new Set((pub.oab_ids ?? []).map((s) => s.toLowerCase()));
    if (!c.oabs.some((o) => minhas.has(o))) return false;
  }
  if (c.processos.length && !(pub.process_id && c.processos.includes(pub.process_id.toLowerCase()))) return false;
  if (c.clientes.length && !(pub.client_id && c.clientes.includes(pub.client_id.toLowerCase()))) return false;
  return true;
}

/** Regras que valem nesta fase, na ordem da tela. */
export function regrasDaFase(regras: readonly RegraCaixa[], fase: Fase): RegraCaixa[] {
  return regras
    .filter((r) => r.ativa && temAcao(r.acoes))
    .filter((r) => (fase === "todas" ? true : fase === "leitura" ? rodaDepoisDaLeitura(r) : !rodaDepoisDaLeitura(r)))
    .sort((a, b) => a.posicao - b.posicao || a.id.localeCompare(b.id));
}

/* ---------------- Aplicação ---------------- */

/** Situação atual da publicação, para decidir o que muda. */
export type EstadoPub = {
  status: string;
  assigned_to: string | null;
  /** Regra que deu o responsável atual (null = definido por pessoa ou nunca definido). */
  assigned_rule_id: string | null;
  labels: readonly string[];
  urgent: boolean;
  /** Já tem prazo sugerido ou confirmado? (bloqueia "sem providência") */
  temPrazo: boolean;
  /**
   * A leitura terminou dizendo que não há providência (IA ou pré-classificador, ai_status "done")?
   * Sem isso (IA desligada, com erro, sem orçamento, ainda na fila, prazo de baixa confiança) a regra
   * nunca manda para "Sem providência": no máximo aplica as outras ações.
   */
  leituraSemProvidencia?: boolean;
};

export type AcaoAplicada = { responsavel?: string; etiquetas?: string[]; urgente?: true; sem_providencia?: true };
export type Acerto = { regraId: string; nome: string; acoes: AcaoAplicada };

export type Plano = {
  /** Colunas a gravar em publications (vazio = nada muda). */
  patch: { assigned_to?: string; assigned_rule_id?: string; inbox_labels?: string[]; urgent?: true; status?: "arquivada" };
  /** Uma linha de histórico por regra que mudou algo. */
  acertos: Acerto[];
  /** Regras que casaram (mesmo sem mudar nada). */
  casaram: string[];
  /** "Sem providência" foi pedido mas não aplicado (prazo, urgência ou situação). */
  semProvidenciaBloqueada: boolean;
};

/**
 * Decide o que aplicar numa publicação. `jaAplicadas`: regras que já mexeram nela antes (não repetem,
 * para não desfazer o que uma pessoa mudou depois). `responsavelValido`: o responsável ainda é da equipe.
 */
export function planejarAplicacao(
  regras: readonly RegraCaixa[],
  pub: PubParaRegra,
  estado: EstadoPub,
  opts: { fase: Fase; jaAplicadas?: ReadonlySet<string>; responsavelValido?: (uid: string) => boolean } = { fase: "todas" },
): Plano {
  const todas = [...regras].sort((a, b) => a.posicao - b.posicao || a.id.localeCompare(b.id));
  const posicao = new Map(todas.map((r) => [r.id, r.posicao] as const));
  const candidatas = regrasDaFase(todas, opts.fase).filter((r) => !opts.jaAplicadas?.has(r.id));
  const casaram = candidatas.filter((r) => regraCasa(r.condicoes, pub));
  const plano: Plano = { patch: {}, acertos: [], casaram: casaram.map((r) => r.id), semProvidenciaBloqueada: false };
  if (!casaram.length) return plano;

  const valido = opts.responsavelValido ?? (() => true);
  const porRegra = new Map<string, AcaoAplicada>();
  const marcar = (id: string, f: (a: AcaoAplicada) => void) => {
    const a = porRegra.get(id) ?? {};
    f(a);
    porRegra.set(id, a);
  };

  // Responsável: a primeira regra (na ordem) que casa e tem responsável válido.
  const resp = casaram.find((r) => r.acoes.responsavel && valido(r.acoes.responsavel));
  if (resp?.acoes.responsavel) {
    const atualDeRegra = estado.assigned_rule_id ? posicao.get(estado.assigned_rule_id) : undefined;
    const pode = !estado.assigned_to
      // dado por uma regra que vem depois na ordem (ex.: entrada x leitura): a primeira vence
      || (estado.assigned_rule_id != null && atualDeRegra != null && atualDeRegra > resp.posicao);
    if (pode && estado.assigned_to !== resp.acoes.responsavel) {
      plano.patch.assigned_to = resp.acoes.responsavel;
      plano.patch.assigned_rule_id = resp.id;
      marcar(resp.id, (a) => { a.responsavel = resp.acoes.responsavel!; });
    }
  }

  // Etiquetas: somam (sem repetir, sem diferença de acento/maiúsculas).
  const labels = [...estado.labels];
  const tem = new Set(labels.map(normalizarTexto));
  for (const r of casaram) {
    for (const e of r.acoes.etiquetas) {
      const k = normalizarTexto(e);
      if (!k || tem.has(k)) continue;
      tem.add(k);
      labels.push(e);
      marcar(r.id, (a) => { (a.etiquetas ??= []).push(e); });
    }
  }
  if (labels.length !== estado.labels.length) plano.patch.inbox_labels = labels.slice(0, 20);

  // Urgente: a primeira que marca.
  const urg = casaram.find((r) => r.acoes.urgente);
  if (urg && !estado.urgent) {
    plano.patch.urgent = true;
    marcar(urg.id, (a) => { a.urgente = true; });
  }

  // Sem providência: só publicação ainda "para ler", sem prazo e sem nenhuma urgência.
  const semProv = casaram.find((r) => r.acoes.sem_providencia);
  if (semProv) {
    const urgente = estado.urgent || !!urg;
    if (estado.status === "nova" && !estado.temPrazo && !urgente && estado.leituraSemProvidencia === true) {
      plano.patch.status = "arquivada";
      marcar(semProv.id, (a) => { a.sem_providencia = true; });
    } else {
      plano.semProvidenciaBloqueada = true;
    }
  }

  plano.acertos = casaram.filter((r) => porRegra.has(r.id)).map((r) => ({ regraId: r.id, nome: r.nome, acoes: porRegra.get(r.id)! }));
  return plano;
}

/* ---------------- Textos ---------------- */

const aspas = (s: string) => `“${s}”`;

function juntar(itens: string[], conj = "ou"): string {
  if (itens.length <= 1) return itens[0] ?? "";
  return `${itens.slice(0, -1).join(", ")} ${conj} ${itens[itens.length - 1]}`;
}

export type Nomes = {
  pessoa?: (id: string) => string | null | undefined;
  oab?: (id: string) => string | null | undefined;
  cliente?: (id: string) => string | null | undefined;
  processo?: (id: string) => string | null | undefined;
  categoria?: (k: string) => string | null | undefined;
};

/** "Tribunal TJSP e o texto contém “penhora”" — frase curta das condições. */
export function descreverCondicoes(c: CondicoesRegra, nomes: Nomes = {}): string {
  const partes: string[] = [];
  const nome = (f: ((id: string) => string | null | undefined) | undefined, id: string, padrao: string) => f?.(id) || padrao;
  if (c.tribunais.length) partes.push(`tribunal ${juntar(c.tribunais)}`);
  if (c.orgao_contem.length) partes.push(`órgão ou vara contém ${juntar(c.orgao_contem.map(aspas))}`);
  if (c.termos.length) partes.push(`o texto contém ${juntar(c.termos.map(aspas))}`);
  if (c.categorias.length) partes.push(`categoria ${juntar(c.categorias.map((k) => nome(nomes.categoria, k, k)))}`);
  if (c.ato_contem.length) partes.push(`o ato contém ${juntar(c.ato_contem.map(aspas))}`);
  if (c.oabs.length) partes.push(`OAB ${juntar(c.oabs.map((id) => nome(nomes.oab, id, "removida")))}`);
  if (c.clientes.length) partes.push(`cliente ${juntar(c.clientes.map((id) => nome(nomes.cliente, id, "removido")))}`);
  if (c.processos.length) partes.push(`processo ${juntar(c.processos.map((id) => nome(nomes.processo, id, "removido")))}`);
  if (!partes.length) return "Toda publicação que chegar";
  const s = juntar(partes, "e");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Atribuir a Maria · etiqueta Urgente · marcar como urgente". */
export function descreverAcoes(a: AcoesRegra | AcaoAplicada, nomes: Nomes = {}): string {
  const partes: string[] = [];
  const resp = (a as AcoesRegra).responsavel;
  if (resp) partes.push(`atribuir a ${nomes.pessoa?.(resp) || "pessoa que saiu da equipe"}`);
  const et = a.etiquetas ?? [];
  if (et.length) partes.push(`${et.length === 1 ? "etiqueta" : "etiquetas"} ${et.join(", ")}`);
  if (a.urgente) partes.push("marcar como urgente");
  if (a.sem_providencia) partes.push("mandar para Sem providência");
  if (!partes.length) return "Nada a fazer";
  const s = partes.join(" · ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
