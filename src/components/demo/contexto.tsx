"use client";
/**
 * Estado da demonstração: um reducer em memória (nada de localStorage, nada de rede) + o hook useDemo().
 * O contrato completo (nomes, regras, exemplos) está no topo de tipos.ts.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { dataCurta } from "@/components/demo/formato";
import type {
  Andamento, ColunaDoBoard, DadosDemo, Evento, ExtrasDaTarefa, Modo, Prazo, Publicacao, Rota, Tarefa, TelaId, TomDoAviso,
} from "@/components/demo/tipos";

export type Aviso = { id: number; mensagem: string; tom: TomDoAviso };

type Estado = {
  dados: DadosDemo;
  /** Histórico de navegação; a última entrada é a rota atual. */
  pilha: Rota[];
  avisos: Aviso[];
  modo: Modo;
  /** Contador para ids criados durante a demonstração (cartões, andamentos, avisos). */
  seq: number;
  /** Quantas vezes a demonstração foi reiniciada: o casco usa como key, para remontar tudo a cada reinício. */
  reinicios: number;
};

type Acao =
  | { tipo: "ir"; rota: Rota }
  | { tipo: "voltar" }
  | { tipo: "substituir"; rota: Rota }
  | { tipo: "fecharDetalhe" }
  | { tipo: "avisar"; mensagem: string; tom: TomDoAviso }
  | { tipo: "tirarAviso"; id: number }
  | { tipo: "modo"; modo: Modo }
  | { tipo: "reiniciar"; dados: DadosDemo }
  | { tipo: "lerPublicacao"; id: string }
  | { tipo: "confirmarPrazoDaPublicacao"; id: string }
  | { tipo: "confirmarPrazo"; id: string }
  | { tipo: "concluirPrazo"; id: string }
  | { tipo: "moverCartao"; id: string; coluna: ColunaDoBoard }
  | { tipo: "marcarRecebido"; id: string }
  | { tipo: "adicionarTarefa"; titulo: string; extras?: ExtrasDaTarefa };

const ROTA_INICIAL: Rota = { tela: "hoje" };
const LIMITE_DA_PILHA = 40;
const mesmaRota = (a: Rota, b: Rota) => a.tela === b.tela && (a.id ?? "") === (b.id ?? "") && (a.aba ?? "") === (b.aba ?? "");

const estadoInicial = (dados: DadosDemo, modo: Modo): Estado => ({ dados, pilha: [ROTA_INICIAL], avisos: [], modo, seq: 1, reinicios: 0 });

/**
 * Andamento registrado pelo escritório hoje, no topo da lista (a lista é "mais recente primeiro"). O processo
 * passa a ter hoje como data do último andamento.
 */
function comAndamento(dados: DadosDemo, seq: number, processoId: string, titulo: string): Pick<DadosDemo, "andamentos" | "processos"> {
  const novo: Andamento = { id: `and-n${seq}`, processoId, data: dados.hoje, titulo, origem: "escritorio" };
  return {
    andamentos: [novo, ...dados.andamentos],
    processos: dados.processos.map((p) => (p.id === processoId && p.ultimoAndamentoEm < dados.hoje ? { ...p, ultimoAndamentoEm: dados.hoje } : p)),
  };
}

/**
 * Confirma um prazo sugerido e/ou uma audiência sugerida. Como no painel: o prazo passa a "confirmado", a
 * publicação de origem (se houver) fica lida, o processo ganha um andamento e, se ainda não existe cartão
 * ligado ao prazo, nasce uma tarefa no Board com vencimento na meta interna.
 */
function confirmar(estado: Estado, alvo: { prazo?: Prazo; evento?: Evento; publicacao?: Publicacao }): Estado {
  const { dados } = estado;
  const { prazo, evento, publicacao } = alvo;
  if (!prazo && !evento && (!publicacao || publicacao.lida)) return estado;
  const processoId = prazo?.processoId ?? evento?.processoId ?? publicacao?.processoId;
  const titulo = prazo ? `Prazo confirmado: ${prazo.titulo}` : evento ? `Audiência confirmada na agenda: ${evento.titulo}` : null;
  const tarefa: Tarefa | null = prazo && !dados.tarefas.some((t) => t.prazoId === prazo.id)
    ? {
        id: `tar-n${estado.seq}`, titulo: prazo.titulo, descricao: `Criada ao confirmar o prazo. Data fatal em ${dataCurta(prazo.dataFatal)}.`,
        coluna: "a_fazer", prioridade: "media", responsavelId: prazo.responsavelId, processoId: prazo.processoId, prazoId: prazo.id,
        vencimento: prazo.metaInterna, criadaEm: dados.hoje, nova: true,
      }
    : null;
  return {
    ...estado,
    seq: estado.seq + 1,
    dados: {
      ...dados,
      ...(titulo && processoId ? comAndamento(dados, estado.seq, processoId, titulo) : {}),
      publicacoes: publicacao && !publicacao.lida ? dados.publicacoes.map((p) => (p.id === publicacao.id ? { ...p, lida: true } : p)) : dados.publicacoes,
      prazos: prazo ? dados.prazos.map((p) => (p.id === prazo.id ? { ...p, status: "confirmado" } : p)) : dados.prazos,
      eventos: evento ? dados.eventos.map((e) => (e.id === evento.id ? { ...e, status: "confirmado" } : e)) : dados.eventos,
      tarefas: tarefa ? [...dados.tarefas, tarefa] : dados.tarefas,
    },
  };
}

function reduzir(estado: Estado, acao: Acao): Estado {
  const { dados } = estado;
  switch (acao.tipo) {
    case "ir": {
      const atual = estado.pilha[estado.pilha.length - 1];
      if (mesmaRota(atual, acao.rota)) return estado;
      return { ...estado, pilha: [...estado.pilha, acao.rota].slice(-LIMITE_DA_PILHA) };
    }
    case "voltar": {
      if (estado.pilha.length > 1) return { ...estado, pilha: estado.pilha.slice(0, -1) };
      const atual = estado.pilha[0];
      return atual.id || atual.aba ? { ...estado, pilha: [{ tela: atual.tela }] } : estado;
    }
    case "substituir": {
      // Troca a rota atual sem empilhar (anterior/próxima dentro de um detalhe): "Voltar" sai do detalhe de uma vez.
      const atual = estado.pilha[estado.pilha.length - 1];
      if (mesmaRota(atual, acao.rota)) return estado;
      return { ...estado, pilha: [...estado.pilha.slice(0, -1), acao.rota] };
    }
    case "fecharDetalhe": {
      // Fecha a gaveta aberta por rota.id e FICA na tela do detalhe, mesmo que a pessoa tenha vindo de outra tela.
      const atual = estado.pilha[estado.pilha.length - 1];
      if (!atual.id) return estado;
      const pilha = estado.pilha.slice(0, -1);
      while (pilha.length && pilha[pilha.length - 1].tela === atual.tela && pilha[pilha.length - 1].id) pilha.pop();
      const anterior = pilha[pilha.length - 1];
      if (!anterior || anterior.tela !== atual.tela) pilha.push({ tela: atual.tela, ...(atual.aba ? { aba: atual.aba } : {}) });
      return { ...estado, pilha };
    }
    case "avisar":
      // No máximo três avisos na tela; o mais antigo sai.
      return { ...estado, seq: estado.seq + 1, avisos: [...estado.avisos, { id: estado.seq, mensagem: acao.mensagem, tom: acao.tom }].slice(-3) };
    case "tirarAviso":
      return { ...estado, avisos: estado.avisos.filter((a) => a.id !== acao.id) };
    case "modo":
      return estado.modo === acao.modo ? estado : { ...estado, modo: acao.modo };
    case "reiniciar":
      return { ...estadoInicial(acao.dados, estado.modo), seq: estado.seq, reinicios: estado.reinicios + 1 };
    case "lerPublicacao": {
      const pub = dados.publicacoes.find((p) => p.id === acao.id);
      if (!pub || pub.lida) return estado;
      return { ...estado, dados: { ...dados, publicacoes: dados.publicacoes.map((p) => (p.id === acao.id ? { ...p, lida: true } : p)) } };
    }
    case "confirmarPrazoDaPublicacao": {
      const pub = dados.publicacoes.find((p) => p.id === acao.id);
      if (!pub) return estado;
      return confirmar(estado, {
        publicacao: pub,
        prazo: dados.prazos.find((p) => p.id === pub.prazoId && p.status === "sugerido"),
        evento: dados.eventos.find((e) => e.id === pub.eventoId && e.status === "sugerido"),
      });
    }
    case "confirmarPrazo": {
      // Pelo id do prazo ou da audiência. Se veio de uma publicação, vale o mesmo que confirmar por ela.
      const prazo = dados.prazos.find((p) => p.id === acao.id && p.status === "sugerido");
      const evento = prazo ? undefined : dados.eventos.find((e) => e.id === acao.id && e.status === "sugerido");
      if (!prazo && !evento) return estado;
      const pub = dados.publicacoes.find((p) => p.id === (prazo ?? evento)?.publicacaoId);
      if (!pub) return confirmar(estado, { prazo, evento });
      return confirmar(estado, {
        publicacao: pub,
        prazo: prazo ?? dados.prazos.find((p) => p.id === pub.prazoId && p.status === "sugerido"),
        evento: evento ?? dados.eventos.find((e) => e.id === pub.eventoId && e.status === "sugerido"),
      });
    }
    case "concluirPrazo": {
      const prazo = dados.prazos.find((p) => p.id === acao.id);
      if (!prazo || prazo.status === "concluido") return estado;
      return {
        ...estado,
        seq: estado.seq + 1,
        dados: {
          ...dados,
          prazos: dados.prazos.map((p) => (p.id === prazo.id ? { ...p, status: "concluido", concluidoEm: dados.hoje } : p)),
          tarefas: dados.tarefas.map((t) => (t.prazoId === prazo.id && t.coluna !== "concluido" ? { ...t, coluna: "concluido" } : t)),
          ...comAndamento(dados, estado.seq, prazo.processoId, `Prazo cumprido: ${prazo.titulo}`),
        },
      };
    }
    case "moverCartao": {
      const tarefa = dados.tarefas.find((t) => t.id === acao.id);
      if (!tarefa || tarefa.coluna === acao.coluna) return estado;
      // O cartão movido vai para o fim da coluna de destino.
      const movida: Tarefa = { ...tarefa, coluna: acao.coluna };
      return { ...estado, dados: { ...dados, tarefas: [...dados.tarefas.filter((t) => t.id !== tarefa.id), movida] } };
    }
    case "marcarRecebido": {
      const lancamento = dados.lancamentos.find((l) => l.id === acao.id);
      if (!lancamento || lancamento.status === "pago") return estado;
      return { ...estado, dados: { ...dados, lancamentos: dados.lancamentos.map((l) => (l.id === acao.id ? { ...l, status: "pago", pagoEm: dados.hoje } : l)) } };
    }
    case "adicionarTarefa": {
      const titulo = acao.titulo.trim().slice(0, 140);
      if (!titulo) return estado;
      const voce = dados.equipe.find((p) => p.voce) ?? dados.equipe[0];
      const nova: Tarefa = {
        id: `tar-n${estado.seq}`, titulo, coluna: "a_fazer", prioridade: "media", responsavelId: voce.id, criadaEm: dados.hoje, nova: true,
        ...acao.extras,
      };
      return { ...estado, seq: estado.seq + 1, dados: { ...dados, tarefas: [...dados.tarefas, nova] } };
    }
  }
}

export type DemoContexto = {
  dados: DadosDemo;
  hoje: string;
  rota: Rota;
  podeVoltar: boolean;
  modo: Modo;
  /** Camada absoluta da moldura onde Gaveta e Dialogo se desenham. */
  camada: HTMLElement | null;
  avisos: Aviso[];
  ir: (rota: Rota | TelaId) => void;
  voltar: () => void;
  /** Troca a rota atual sem empilhar (ex.: anterior/próxima dentro de um detalhe). */
  substituir: (rota: Rota) => void;
  /** Fecha a gaveta aberta por rota.id e continua na mesma tela (use no aoFechar das gavetas de detalhe por rota). */
  fecharDetalhe: () => void;
  /** Contador de reinícios (key do casco). */
  reinicios: number;
  avisar: (mensagem: string, tom?: TomDoAviso) => void;
  marcarPublicacaoLida: (id: string) => void;
  confirmarPrazoDaPublicacao: (id: string) => void;
  /** Confirma pelo id do Prazo ou do Evento sugerido (com ou sem publicação de origem). */
  confirmarPrazo: (id: string) => void;
  concluirPrazo: (id: string) => void;
  moverCartao: (id: string, coluna: ColunaDoBoard) => void;
  marcarRecebido: (idLancamento: string) => void;
  adicionarTarefa: (titulo: string, extras?: ExtrasDaTarefa) => void;
  definirModo: (modo: Modo) => void;
  reiniciar: () => void;
  /** Uso do casco (demo.tsx). */
  registrarCamada: (el: HTMLElement | null) => void;
  dispensarAviso: (id: number) => void;
};

const Contexto = createContext<DemoContexto | null>(null);

const DURACAO_DO_AVISO_MS = 4200;

export function DemoProvider({ dados, modoInicial = "computador", children }: { dados: DadosDemo; modoInicial?: Modo; children: ReactNode }) {
  const [estado, despachar] = useReducer(reduzir, undefined, () => estadoInicial(dados, modoInicial));
  const [camada, registrarCamada] = useState<HTMLElement | null>(null);

  // Cada aviso some sozinho. Os timers ficam fora do estado e são limpos ao desmontar.
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const mapa = timers.current;
    for (const a of estado.avisos) {
      if (!mapa.has(a.id)) mapa.set(a.id, setTimeout(() => { mapa.delete(a.id); despachar({ tipo: "tirarAviso", id: a.id }); }, DURACAO_DO_AVISO_MS));
    }
    for (const [id, t] of mapa) {
      if (!estado.avisos.some((a) => a.id === id)) { clearTimeout(t); mapa.delete(id); }
    }
  }, [estado.avisos]);
  useEffect(() => {
    const mapa = timers.current;
    return () => { for (const t of mapa.values()) clearTimeout(t); mapa.clear(); };
  }, []);

  const ir = useCallback((rota: Rota | TelaId) => despachar({ tipo: "ir", rota: typeof rota === "string" ? { tela: rota } : rota }), []);
  const voltar = useCallback(() => despachar({ tipo: "voltar" }), []);
  const substituir = useCallback((rota: Rota) => despachar({ tipo: "substituir", rota }), []);
  const fecharDetalhe = useCallback(() => despachar({ tipo: "fecharDetalhe" }), []);
  const avisar = useCallback((mensagem: string, tom: TomDoAviso = "ok") => despachar({ tipo: "avisar", mensagem, tom }), []);
  const dispensarAviso = useCallback((id: number) => despachar({ tipo: "tirarAviso", id }), []);
  const marcarPublicacaoLida = useCallback((id: string) => despachar({ tipo: "lerPublicacao", id }), []);
  const confirmarPrazoDaPublicacao = useCallback((id: string) => despachar({ tipo: "confirmarPrazoDaPublicacao", id }), []);
  const confirmarPrazo = useCallback((id: string) => despachar({ tipo: "confirmarPrazo", id }), []);
  const concluirPrazo = useCallback((id: string) => despachar({ tipo: "concluirPrazo", id }), []);
  const moverCartao = useCallback((id: string, coluna: ColunaDoBoard) => despachar({ tipo: "moverCartao", id, coluna }), []);
  const marcarRecebido = useCallback((id: string) => despachar({ tipo: "marcarRecebido", id }), []);
  const adicionarTarefa = useCallback((titulo: string, extras?: ExtrasDaTarefa) => despachar({ tipo: "adicionarTarefa", titulo, extras }), []);
  const definirModo = useCallback((modo: Modo) => despachar({ tipo: "modo", modo }), []);
  const reiniciar = useCallback(() => despachar({ tipo: "reiniciar", dados }), [dados]);

  const rota = estado.pilha[estado.pilha.length - 1];
  const podeVoltar = estado.pilha.length > 1 || !!rota.id || !!rota.aba;

  const valor = useMemo<DemoContexto>(() => ({
    dados: estado.dados, hoje: estado.dados.hoje, rota, podeVoltar, modo: estado.modo, camada, avisos: estado.avisos, reinicios: estado.reinicios,
    ir, voltar, substituir, fecharDetalhe, avisar, marcarPublicacaoLida, confirmarPrazoDaPublicacao, confirmarPrazo, concluirPrazo, moverCartao, marcarRecebido, adicionarTarefa,
    definirModo, reiniciar, registrarCamada, dispensarAviso,
  }), [
    estado.dados, estado.modo, estado.avisos, estado.reinicios, rota, podeVoltar, camada,
    ir, voltar, substituir, fecharDetalhe, avisar, marcarPublicacaoLida, confirmarPrazoDaPublicacao, confirmarPrazo, concluirPrazo, moverCartao, marcarRecebido, adicionarTarefa,
    definirModo, reiniciar, dispensarAviso,
  ]);

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/** Estado e ações da demonstração. Só funciona dentro de <Demo> (que monta o DemoProvider). */
export function useDemo(): DemoContexto {
  const ctx = useContext(Contexto);
  if (!ctx) throw new Error("useDemo() precisa estar dentro de <Demo>.");
  return ctx;
}
