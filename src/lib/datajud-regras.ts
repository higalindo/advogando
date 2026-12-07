/**
 * Regras puras da situação da consulta ao DataJud por processo (sem servidor, sem banco):
 *  - qual foi o resultado da última consulta (status guardado em processes.datajud_status);
 *  - o motivo provável quando o processo vem vazio ou não vem (segredo de justiça, ainda não indexado,
 *    tribunal fora da cobertura, fonte indisponível), em linguagem simples;
 *  - quando o rodízio diário de andamentos tenta de novo;
 *  - leitura dos assuntos do DataJud (formato varia entre tribunais).
 * Testadas em tests/datajud-situacao.test.ts.
 */

export type StatusDatajud =
  | "ok"                  // achou o processo e há movimentações
  | "vazio"               // achou o processo, mas sem nenhuma movimentação pública
  | "nao_encontrado"      // o índice do tribunal não devolveu o processo
  | "sem_indice"          // tribunal sem índice na API pública (fora da cobertura)
  | "fonte_indisponivel"; // erro, tempo esgotado ou recusa da API

export const STATUS_DATAJUD: readonly StatusDatajud[] = ["ok", "vazio", "nao_encontrado", "sem_indice", "fonte_indisponivel"] as const;
export const isStatusDatajud = (v: unknown): v is StatusDatajud => typeof v === "string" && (STATUS_DATAJUD as readonly string[]).includes(v);

/** Mensagens de erro gravadas em processes.datajud_erro (src/lib/datajud.ts e syncAndamentos). */
const RE_NAO_ENCONTRADO = /n[aã]o encontrado no datajud/i;
const RE_SEM_INDICE = /sem [ií]ndice|n[aã]o tem [ií]ndice|[ií]ndice api_publica_\S+ n[aã]o encontrado/i;
const RE_NUMERO_INVALIDO = /n[uú]mero do processo inv[aá]lido/i;

/**
 * Status a partir do que o rodízio já grava hoje (datajud_erro e ultimo_andamento_at). Serve para preencher a
 * coluna nova depois de cada rodada e como plano B na tela quando a coluna ainda não existe.
 */
export function statusPeloRegistro(r: { checadoEm?: string | null; erro?: string | null; ultimoAndamentoEm?: string | null }): StatusDatajud | null {
  if (!r.checadoEm) return null;
  const e = (r.erro ?? "").trim();
  if (!e) return r.ultimoAndamentoEm ? "ok" : "vazio";
  // Índice primeiro: "Índice api_publica_x não encontrado no DataJud" também contém "não encontrado no DataJud"
  if (RE_SEM_INDICE.test(e) || RE_NUMERO_INVALIDO.test(e)) return "sem_indice";
  if (RE_NAO_ENCONTRADO.test(e)) return "nao_encontrado";
  return "fonte_indisponivel";
}

// ---------------------------------------------------------------------
// Próxima tentativa
// ---------------------------------------------------------------------

/** 1ª rodada do cron de andamentos (vercel.json: "0,20,40 8-10 * * *", UTC = 5h às 7h40 em Brasília). */
export const ANDAMENTOS_HORA_UTC = 8;
/** O rodízio não reconsulta o mesmo processo antes disso (ANDAMENTOS_INTERVALO_H em src/lib/sync.ts). */
export const ANDAMENTOS_INTERVALO_H = 20;

/**
 * Próxima rodada em que o processo volta a ser consultado: a primeira execução do cron (8h UTC) depois de
 * `checadoEm + 20 h`. Sem consulta ainda, a próxima execução a partir de agora.
 */
export function proximaConsultaDatajud(checadoEm: string | null | undefined, agora = Date.now()): string {
  const t = checadoEm ? Date.parse(checadoEm) : NaN;
  const base = Math.max(Number.isFinite(t) ? t + ANDAMENTOS_INTERVALO_H * 3_600_000 : agora, agora);
  const d = new Date(base);
  let alvo = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), ANDAMENTOS_HORA_UTC, 0, 0);
  if (alvo < base) alvo += 86_400_000;
  return new Date(alvo).toISOString();
}

// ---------------------------------------------------------------------
// Aviso de processo sem dados
// ---------------------------------------------------------------------

export type AvisoDatajud = {
  status: StatusDatajud;
  /** Título curto para a tela. */
  titulo: string;
  /** Motivo provável, em linguagem simples. */
  motivo: string;
  /** O que a pessoa pode fazer. */
  dica: string;
  tom: "info" | "warn";
  ultimaEm: string | null;
  /** null: não tentaremos de novo sozinhos (ex.: tribunal fora da cobertura). */
  proximaEm: string | null;
};

/** Ano do processo (AAAA do número CNJ) ou null. */
function anoDoNumero(numero?: string | null) {
  const d = String(numero ?? "").replace(/\D/g, "");
  if (d.length !== 20) return null;
  const ano = Number(d.slice(9, 13));
  return ano >= 1900 && ano <= 2200 ? ano : null;
}

/**
 * Aviso para a ficha do processo quando o DataJud não trouxe dados (ou falhou). Devolve null quando não há
 * o que avisar: ainda não consultado, ou consulta com movimentações.
 *  - `fonteComErroDepois`: a leitura do tribunal (tribunal_reads) teve erro depois da última consulta do processo
 *    (ex.: chave recusada ou pausa do DataJud na rodada de hoje) → a fonte está indisponível agora.
 *  - `cadastradoEm`: quando o processo entrou no sistema (processo recém-distribuído demora a aparecer).
 */
export function avisoDatajud(p: {
  status?: string | null;
  checadoEm?: string | null;
  erro?: string | null;
  ultimoAndamentoEm?: string | null;
  numero?: string | null;
  tribunal?: string | null;
  temIndice: boolean;
  temChave: boolean;
  fonteComErroDepois?: boolean;
  cadastradoEm?: string | null;
}, agora = Date.now()): AvisoDatajud | null {
  const ultimaEm = p.checadoEm ?? null;
  const trib = (p.tribunal ?? "").trim().toUpperCase() || "deste tribunal";

  // Fora da cobertura: nem chegamos a consultar (ou a consulta disse que não há índice)
  const statusGravado = isStatusDatajud(p.status) ? p.status : null;
  const status: StatusDatajud | null = !p.temIndice
    ? "sem_indice"
    : p.fonteComErroDepois
      ? "fonte_indisponivel"
      : statusGravado ?? statusPeloRegistro({ checadoEm: p.checadoEm, erro: p.erro, ultimoAndamentoEm: p.ultimoAndamentoEm });

  if (!status || status === "ok") return null;
  const proxima = proximaConsultaDatajud(p.checadoEm, agora);

  if (status === "sem_indice") {
    return {
      status, tom: "info", ultimaEm, proximaEm: null,
      titulo: "Tribunal fora da cobertura do DataJud",
      motivo: `A consulta pública do CNJ não tem os andamentos ${trib === "deste tribunal" ? trib : `do ${trib}`} (o STF e alguns órgãos não enviam dados para ela).`,
      dica: "As publicações do DJEN continuam chegando normalmente. Para os andamentos, consulte o site do tribunal.",
    };
  }
  if (!p.temChave) {
    return {
      status: "fonte_indisponivel", tom: "warn", ultimaEm, proximaEm: null,
      titulo: "Consulta ao DataJud desligada",
      motivo: "A leitura automática de andamentos não está ligada nesta instalação.",
      dica: "As publicações do DJEN continuam chegando normalmente.",
    };
  }
  if (status === "fonte_indisponivel") {
    return {
      status, tom: "warn", ultimaEm, proximaEm: proxima,
      titulo: "O DataJud não respondeu",
      motivo: "Na última tentativa a consulta pública do CNJ estava fora do ar, demorou demais ou pediu uma pausa. Não é um problema do processo.",
      dica: "Tentamos de novo sozinhos na próxima rodada. Nada a fazer agora.",
    };
  }
  if (status === "vazio") {
    return {
      status, tom: "info", ultimaEm, proximaEm: proxima,
      titulo: "Processo encontrado, ainda sem andamentos públicos",
      motivo: "O DataJud tem o processo, mas o tribunal ainda não enviou nenhuma movimentação. É comum em processo recém-distribuído; o envio dos tribunais atrasa alguns dias.",
      dica: "Tentamos de novo todos os dias. As publicações do DJEN continuam chegando normalmente.",
    };
  }
  // nao_encontrado: recente → ainda não indexado; antigo → provável segredo de justiça
  const ano = anoDoNumero(p.numero);
  const anoAtual = new Date(agora).getUTCFullYear();
  const cad = p.cadastradoEm ? Date.parse(p.cadastradoEm) : NaN;
  const recente = (ano !== null && ano >= anoAtual) || (Number.isFinite(cad) && agora - cad < 15 * 86_400_000 && ano !== null && ano >= anoAtual - 1);
  return recente
    ? {
        status, tom: "info", ultimaEm, proximaEm: proxima,
        titulo: "Número ainda não aparece no DataJud",
        motivo: "O processo parece recente. Os tribunais enviam os dados ao CNJ com alguns dias ou semanas de atraso, e o número ainda não foi indexado.",
        dica: "Tentamos de novo todos os dias. Confira se o número está certo.",
      }
    : {
        status, tom: "warn", ultimaEm, proximaEm: proxima,
        titulo: "Processo não aparece no DataJud",
        motivo: "O motivo mais provável é segredo de justiça ou sigilo: esses processos não ficam na consulta pública do CNJ. Também pode ser número digitado errado ou um tribunal que ainda não enviou este processo.",
        dica: "Confira o número. Se o processo é sigiloso, acompanhe pelo site do tribunal; as publicações do DJEN continuam chegando.",
      };
}

// ---------------------------------------------------------------------
// Assuntos do DataJud
// ---------------------------------------------------------------------

/**
 * Nomes dos assuntos do processo. O DataJud devolve `assuntos` como lista de objetos { codigo, nome }, mas há
 * tribunais com lista de listas. Principal primeiro (quando marcado), sem repetição, até `max`.
 */
export function assuntosDatajud(assuntos: unknown, max = 3): string[] {
  const out: { nome: string; principal: boolean }[] = [];
  const visitar = (x: unknown, prof: number) => {
    if (prof > 3 || x == null) return;
    if (Array.isArray(x)) { for (const y of x) visitar(y, prof + 1); return; }
    if (typeof x === "object") {
      const o = x as Record<string, unknown>;
      const nome = typeof o.nome === "string" ? o.nome.replace(/\s+/g, " ").trim() : "";
      if (nome) out.push({ nome: nome.slice(0, 200), principal: o.principal === true });
    }
  };
  visitar(assuntos, 0);
  const vistos = new Set<string>();
  return out
    .sort((a, b) => Number(b.principal) - Number(a.principal))
    .filter((a) => { const k = a.nome.toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true; })
    .slice(0, max)
    .map((a) => a.nome);
}
