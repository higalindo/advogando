"use client";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "@/lib/nav-painel";
import { UserRoundCog, Milestone, X } from "lucide-react";
import { trocarResponsavelLote, mudarFaseLote } from "../../_actions/processos";
import { FASES } from "./dados";
import { Modal } from "./modal";

/** Até 50 processos marcados por vez (uma página da lista). */
export const MAX_SELECAO = 50;

type Ctx = { marcados: Set<string>; alternar: (id: string) => void; todos: (ids: string[], marcar: boolean) => void; limpar: () => void };
const SelecaoCtx = createContext<Ctx | null>(null);
const useSelecao = () => {
  const c = useContext(SelecaoCtx);
  if (!c) throw new Error("SelecaoProcessos ausente");
  return c;
};

/**
 * Seleção de processos na lista (ações em lote): checkbox por linha, "Marcar todos (até 50)" no cabeçalho
 * e a barra "N processo(s) marcado(s)" com Trocar responsável, Mudar fase e Limpar seleção.
 * A página (server) renderiza a tabela; estes pedaços são client e conversam pelo contexto.
 * Uma navegação (filtro, página) limpa a seleção: `chave` muda junto com a URL.
 */
export function SelecaoProcessos({ chave, children }: { chave: string; children: ReactNode }) {
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set());
  const [vista, setVista] = useState(chave);
  if (vista !== chave) { setVista(chave); setMarcados(new Set()); }
  const ctx = useMemo<Ctx>(() => ({
    marcados,
    alternar: (id) => setMarcados((m) => {
      const n = new Set(m);
      if (n.has(id)) n.delete(id); else if (n.size < MAX_SELECAO) n.add(id);
      return n;
    }),
    todos: (ids, marcar) => setMarcados((m) => {
      const n = new Set(m);
      for (const id of ids) { if (!marcar) n.delete(id); else if (n.size < MAX_SELECAO) n.add(id); }
      return n;
    }),
    limpar: () => setMarcados(new Set()),
  }), [marcados]);
  return <SelecaoCtx.Provider value={ctx}>{children}</SelecaoCtx.Provider>;
}

export function CheckboxLinha({ id, rotulo }: { id: string; rotulo: string }) {
  const { marcados, alternar } = useSelecao();
  const on = marcados.has(id);
  const cheio = !on && marcados.size >= MAX_SELECAO;
  return (
    <input type="checkbox" className="size-4 cursor-pointer accent-[var(--color-brand)] disabled:cursor-not-allowed" checked={on} disabled={cheio}
      aria-label={`Marcar ${rotulo}`} title={cheio ? `Até ${MAX_SELECAO} processos por vez` : undefined} onChange={() => alternar(id)} />
  );
}

export function CheckboxTodos({ ids }: { ids: string[] }) {
  const { marcados, todos } = useSelecao();
  const ref = useRef<HTMLInputElement>(null);
  const n = ids.filter((id) => marcados.has(id)).length;
  const tudo = ids.length > 0 && n === Math.min(ids.length, MAX_SELECAO);
  useEffect(() => { if (ref.current) ref.current.indeterminate = n > 0 && !tudo; }, [n, tudo]);
  return (
    <input ref={ref} type="checkbox" className="size-4 cursor-pointer accent-[var(--color-brand)]" checked={tudo}
      aria-label={`Marcar todos (até ${MAX_SELECAO})`} title={`Marcar todos (até ${MAX_SELECAO})`}
      onChange={() => todos(ids, !tudo)} />
  );
}

type Membro = { id: string; nome: string };

/** Barra das ações em lote: aparece quando há processo marcado. */
export function BarraLote({ membros, userId, podeEditar, podeTrocarResponsavel = true }: { membros: Membro[]; userId: string; podeEditar: boolean; podeTrocarResponsavel?: boolean }) {
  const { marcados, limpar } = useSelecao();
  const [modal, setModal] = useState<"resp" | "fase" | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const n = marcados.size;
  useEffect(() => { if (!aviso) return; const t = setTimeout(() => setAviso(null), 8000); return () => clearTimeout(t); }, [aviso]);
  if (!n && !aviso) return null;
  const plural = n === 1 ? "processo marcado" : "processos marcados";
  return (
    <>
      {n > 0 ? (
        <div role="region" aria-label="Ações nos processos marcados"
          className="sticky top-16 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-[14px] border border-brand-100 bg-brand-50 px-4 py-2.5 text-ui text-ink shadow-raised">
          <span aria-live="polite" className="mr-1"><span className="font-mono tabular-nums">{n}</span> {plural}</span>
          {podeEditar ? (
            <>
              {podeTrocarResponsavel && (
                <button type="button" className="btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-sm" onClick={() => setModal("resp")}>
                  <UserRoundCog size={14} aria-hidden />Trocar responsável
                </button>
              )}
              <button type="button" className="btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-sm" onClick={() => setModal("fase")}>
                <Milestone size={14} aria-hidden />Mudar fase
              </button>
            </>
          ) : <span className="text-small text-muted">Sua função não permite editar processos.</span>}
          <button type="button" className="btn-link ml-auto inline-flex items-center gap-1 text-sm" onClick={limpar}><X size={14} aria-hidden />Limpar seleção</button>
        </div>
      ) : (
        <p role="status" className="mb-3 rounded-[14px] border border-brand-100 bg-brand-50 px-4 py-2.5 text-small text-brand-700">{aviso}</p>
      )}
      <TrocarResponsavel aberto={modal === "resp"} ids={[...marcados]} membros={membros} userId={userId}
        onFechar={() => setModal(null)} onFeito={(t) => { setModal(null); limpar(); setAviso(t); }} />
      <MudarFase aberto={modal === "fase"} ids={[...marcados]} onFechar={() => setModal(null)} onFeito={(t) => { setModal(null); limpar(); setAviso(t); }} />
    </>
  );
}

const procs = (n: number) => `${n} processo${n === 1 ? "" : "s"}`;

function TrocarResponsavel({ aberto, ids, membros, userId, onFechar, onFeito }: {
  aberto: boolean; ids: string[]; membros: Membro[]; userId: string; onFechar: () => void; onFeito: (texto: string) => void;
}) {
  const router = useRouter();
  const uid = useId();
  const [resp, setResp] = useState("");
  const [levar, setLevar] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal aberto={aberto} titulo={`Trocar o responsável de ${procs(ids.length)}`} onFechar={() => { setResp(""); setLevar(true); setErro(null); onFechar(); }}
      sub="Cada processo marcado passa para a pessoa escolhida e sai de quem cuidava dele.">
      <form className="grid gap-4" data-dirty={resp ? "1" : undefined} onReset={() => { setResp(""); setLevar(true); }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!resp) { setErro("Escolha o novo responsável."); return; }
          setErro(null);
          start(async () => {
            const r = await trocarResponsavelLote({ ids, responsavelId: resp === "nenhum" ? null : resp, levarTrabalho: levar && resp !== "nenhum" });
            if (!r.ok) { setErro(r.error); return; }
            const junto = levar && resp !== "nenhum" ? ` Foram junto: ${r.prazos} prazo(s), ${r.compromissos} compromisso(s) e ${r.tarefas} tarefa(s).` : "";
            const falha = r.falhas ? " Parte do trabalho aberto não pôde ser transferida (função sem permissão)." : "";
            setResp(""); setLevar(true);
            onFeito(`Responsável trocado em ${procs(r.processos)}.${junto}${falha}`);
            router.refresh();
          });
        }}>
        <label className="text-sm font-medium text-ink" htmlFor={`${uid}-resp`}>Novo responsável
          <select id={`${uid}-resp`} className="input mt-1" value={resp} onChange={(e) => setResp(e.target.value)} aria-invalid={erro && !resp ? true : undefined}>
            <option value="">Escolha</option>
            {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.nome} (você)` : m.nome}</option>)}
            <option value="nenhum">Sem responsável</option>
          </select>
        </label>
        <label className="flex items-start gap-2.5 text-sm text-ink">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand)]" checked={levar} disabled={resp === "nenhum"} onChange={(e) => setLevar(e.target.checked)} />
          <span>Levar junto o trabalho aberto de cada processo
            <span className="hint block">Prazos em aberto, compromissos futuros e tarefas abertas que estavam com a pessoa anterior passam para a nova. As publicações seguem o responsável do processo.</span>
          </span>
        </label>
        {erro && <p role="alert" className="text-sm text-danger">{erro}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="reset" className="btn-ghost" onClick={() => { setErro(null); onFechar(); }}>Cancelar</button>
          <button className="btn-primary" disabled={pending || !resp}>{pending ? "Trocando…" : `Trocar em ${procs(ids.length)}`}</button>
        </div>
      </form>
    </Modal>
  );
}

function MudarFase({ aberto, ids, onFechar, onFeito }: { aberto: boolean; ids: string[]; onFechar: () => void; onFeito: (texto: string) => void }) {
  const router = useRouter();
  const uid = useId();
  const [fase, setFase] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal aberto={aberto} titulo={`Mudar a fase de ${procs(ids.length)}`} onFechar={() => { setFase(""); setErro(null); onFechar(); }}
      sub="Todos os processos marcados vão para a fase escolhida.">
      <form className="grid gap-4" data-dirty={fase ? "1" : undefined} onReset={() => setFase("")}
        onSubmit={(e) => {
          e.preventDefault();
          if (!fase) return;
          setErro(null);
          start(async () => {
            const r = await mudarFaseLote({ ids, fase });
            if (!r.ok) { setErro(r.error); return; }
            setFase("");
            onFeito(`Fase alterada em ${procs(r.processos)}.`);
            router.refresh();
          });
        }}>
        <label className="text-sm font-medium text-ink" htmlFor={`${uid}-fase`}>Nova fase
          <select id={`${uid}-fase`} className="input mt-1" value={fase} onChange={(e) => setFase(e.target.value)}>
            <option value="">Escolha</option>
            {FASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        {erro && <p role="alert" className="text-sm text-danger">{erro}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="reset" className="btn-ghost" onClick={() => { setErro(null); onFechar(); }}>Cancelar</button>
          <button className="btn-primary" disabled={pending || !fase}>{pending ? "Mudando…" : `Mudar em ${procs(ids.length)}`}</button>
        </div>
      </form>
    </Modal>
  );
}
