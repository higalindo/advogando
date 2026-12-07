"use client";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Plus } from "lucide-react";
import { createTaskV2 } from "../../../_actions/board";
import { TIPOS_TAREFA, TIPO_PADRAO, RECORRENCIAS } from "../../board/board-config";
import { Modal } from "../modal";

type Membro = { id: string; nome: string };

/** Soma dias a "AAAA-MM-DD". */
const somar = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * "+ Criar tarefa" direto do processo: a tarefa nasce ligada a ele (e ao cliente).
 * Atalhos Hoje/Amanhã, tipo, responsável; "Mais opções" abre prioridade, detalhes, recorrência,
 * passos, apoio e quem pediu. "Criar e abrir" leva ao cartão no Board.
 */
export function NovaTarefa({ processId, clientId, membros, userId, responsavelPadrao, hoje, rotulo = "Criar tarefa", classe = "btn-ghost" }: {
  processId: string; clientId: string | null; membros: Membro[]; userId: string; responsavelPadrao: string | null; hoje: string;
  rotulo?: string; classe?: string;
}) {
  const router = useRouter();
  const uid = useId();
  const form = useRef<HTMLFormElement>(null);
  const abrirDepois = useRef(false);
  const [aberto, setAberto] = useState(false);
  const [data, setData] = useState("");
  const [mais, setMais] = useState(false);
  const [erro, setErro] = useState<{ texto: string; campo?: string } | null>(null);
  const [pending, start] = useTransition();
  const respInicial = responsavelPadrao && membros.some((m) => m.id === responsavelPadrao) ? responsavelPadrao : userId;

  const limpar = () => { setData(""); setMais(false); setErro(null); };
  const fechar = () => { limpar(); setAberto(false); };

  return (
    <>
      <button type="button" className={`${classe} inline-flex items-center gap-1.5`} onClick={() => setAberto(true)}>
        <Plus size={14} aria-hidden />{rotulo}
      </button>
      <Modal aberto={aberto} titulo="Nova tarefa do processo" sub="A tarefa já nasce ligada a este processo." onFechar={fechar}>
        <form ref={form} className="grid gap-4" onReset={limpar}
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            fd.set("process_id", processId);
            if (clientId) fd.set("client_id", clientId);
            if (fd.get("alta") === "on") fd.set("priority", "alta");
            fd.delete("alta");
            const abrir = abrirDepois.current;
            abrirDepois.current = false;
            setErro(null);
            start(async () => {
              const r = await createTaskV2(fd);
              if (!r.ok) { setErro({ texto: r.error, campo: r.field }); return; }
              form.current?.reset();
              setAberto(false);
              if (abrir) router.push(`/app/board?tab=tarefas&card=t.${r.id}`);
              else router.refresh();
            });
          }}>
          <label className="text-sm font-medium text-ink" htmlFor={`${uid}-t`}>O que precisa ser feito
            <input id={`${uid}-t`} name="title" className="input mt-1" required maxLength={200} aria-invalid={erro?.campo === "title" ? true : undefined} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-sm font-medium text-ink" htmlFor={`${uid}-d`}>Para quando</label>
              <input id={`${uid}-d`} name="due_date" type="date" className="input mt-1" value={data} onChange={(e) => setData(e.target.value)} />
              <span className="mt-1.5 flex gap-1.5">
                <button type="button" className={`badge cursor-pointer rounded-full ${data === hoje ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line bg-sheet text-ink-2"}`} onClick={() => setData(hoje)}>Hoje</button>
                <button type="button" className={`badge cursor-pointer rounded-full ${data === somar(hoje, 1) ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line bg-sheet text-ink-2"}`} onClick={() => setData(somar(hoje, 1))}>Amanhã</button>
                {data && <button type="button" className="btn-link text-small" onClick={() => setData("")}>Sem data</button>}
              </span>
            </div>
            <label className="text-sm font-medium text-ink" htmlFor={`${uid}-tipo`}>Tipo
              <select id={`${uid}-tipo`} name="tipo" className="input mt-1" defaultValue={TIPO_PADRAO}>
                {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          </div>
          <label className="text-sm font-medium text-ink" htmlFor={`${uid}-r`}>Responsável
            <select id={`${uid}-r`} name="assigned_to" className="input mt-1" defaultValue={respInicial}>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.nome} (você)` : m.nome}</option>)}
            </select>
          </label>
          <button type="button" className="btn-link justify-self-start text-sm" aria-expanded={mais} onClick={() => setMais((v) => !v)}>
            {mais ? "Menos opções" : "Mais opções"}
          </button>
          {mais && (
            <div className="grid gap-3 rounded-[12px] border border-line bg-canvas/40 p-4">
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" name="alta" className="size-4 accent-[var(--color-brand)]" />Prioridade alta
              </label>
              <label className="text-sm font-medium text-ink" htmlFor={`${uid}-desc`}>Detalhes
                <textarea id={`${uid}-desc`} name="description" rows={3} maxLength={4000} className="input mt-1" />
              </label>
              <label className="text-sm font-medium text-ink" htmlFor={`${uid}-ck`}>Passos <span className="font-normal text-muted">(um por linha)</span>
                <textarea id={`${uid}-ck`} name="checklist" rows={3} className="input mt-1" />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-medium text-ink" htmlFor={`${uid}-rec`}>Repetir
                  <select id={`${uid}-rec`} name="recorrencia" className="input mt-1" defaultValue="">
                    <option value="">Não repete</option>
                    {RECORRENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium text-ink" htmlFor={`${uid}-ap`}>Apoio
                  <select id={`${uid}-ap`} name="apoio_id" className="input mt-1" defaultValue="">
                    <option value="">Ninguém</option>
                    {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium text-ink" htmlFor={`${uid}-rq`}>Quem pediu
                  <select id={`${uid}-rq`} name="requested_by" className="input mt-1" defaultValue="">
                    <option value="">Não informar</option>
                    {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.nome} (você)` : m.nome}</option>)}
                  </select>
                </label>
              </div>
            </div>
          )}
          {erro && <p role="alert" className="text-sm text-danger">{erro.texto}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="reset" className="btn-ghost" onClick={() => setAberto(false)}>Cancelar</button>
            <button className="btn-ghost" disabled={pending} onClick={() => { abrirDepois.current = true; }}>Criar e abrir</button>
            <button className="btn-primary" disabled={pending} onClick={() => { abrirDepois.current = false; }}>{pending ? "Criando…" : "Criar tarefa"}</button>
          </div>
        </form>
      </Modal>
    </>
  );
}
