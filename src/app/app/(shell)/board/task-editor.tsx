"use client";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { ActionButton } from "@/components/app/action";
import { updateTaskV2, setChecklist, archiveTask, moveTaskV2 } from "../../_actions/board";
import { TIPOS_TAREFA, RECORRENCIAS, LABEL_CLASS, MAX_LABELS_POR_TAREFA, MAX_CHECKLIST, type ChecklistItem, type TaskInput, type TaskCol } from "./board-config";
import type { LabelChip } from "./task-card";
import type { Opcao } from "./new-task-form";
import { DeleteTaskButton } from "./delete-task";

export type TaskData = {
  id: string; title: string; description: string; tipo: string; assigned_to: string; apoio_id: string; requested_by: string;
  due_date: string; priority: string; process_id: string; client_id: string; labels: string[]; recorrencia: string;
  checklist: ChecklistItem[]; archived: boolean; deadlineLinked: boolean;
};

/** Edição completa da tarefa dentro da gaveta, com checklist que salva a cada marcação. */
export function TaskEditor({ task, col, cols, membros, processos, clientes, etiquetas, podeExcluir = false, closeHref }: {
  task: TaskData; col: TaskCol; cols: { key: TaskCol; label: string }[]; membros: Opcao[]; processos: Opcao[]; clientes: Opcao[]; etiquetas: LabelChip[];
  /** Mostra "Excluir" (permissão tarefa.excluir). `closeHref`: para onde ir depois de excluir. */
  podeExcluir?: boolean; closeHref?: string;
}) {
  const inicial: TaskInput = {
    title: task.title, description: task.description, tipo: task.tipo, assigned_to: task.assigned_to, apoio_id: task.apoio_id,
    requested_by: task.requested_by, due_date: task.due_date, priority: task.priority, process_id: task.process_id,
    client_id: task.client_id, labels: task.labels, recorrencia: task.recorrencia,
  };
  const [v, setV] = useState<TaskInput>(inicial);
  const [base, setBase] = useState(JSON.stringify(inicial));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(v) !== base;
  const set = <K extends keyof TaskInput>(k: K, val: TaskInput[K]) => { setV((o) => ({ ...o, [k]: val })); setMsg(null); };
  const labels = v.labels ?? [];
  const bloqueado = task.archived;

  return (
    <div className="space-y-6">
      {task.archived && (
        <p className="rounded-xl border border-warn/40 bg-warn-50 px-3 py-2 text-sm">Tarefa arquivada. Restaure para editar ou mover.</p>
      )}
      {task.deadlineLinked && (
        <p className="rounded-xl border border-line bg-sunken px-3 py-2 text-sm">Esta tarefa veio de um prazo. O prazo agora anda na aba Prazos; título e data seguem o prazo.</p>
      )}

      {!task.archived && !task.deadlineLinked && <MoverTarefa id={task.id} col={col} cols={cols} />}

      <form className="grid gap-3 sm:grid-cols-2" data-dirty={dirty ? "true" : undefined} aria-label="Dados da tarefa"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await updateTaskV2(task.id, v);
            if (r.ok) { setBase(JSON.stringify(v)); setMsg({ ok: true, text: "Salvo." }); }
            else setMsg({ ok: false, text: r.error });
          });
        }}>
        <fieldset disabled={bloqueado} className="contents">
          <div className="sm:col-span-2">
            <label htmlFor="te-title" className="label">O que precisa ser feito</label>
            <input id="te-title" data-autofocus className="input" maxLength={200} value={v.title} onChange={(e) => set("title", e.target.value)} disabled={task.deadlineLinked || bloqueado} />
          </div>
          <div>
            <label htmlFor="te-resp" className="label">Responsável</label>
            <select id="te-resp" className="input" value={v.assigned_to ?? ""} onChange={(e) => set("assigned_to", e.target.value)}>
              <option value="">Sem responsável</option>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="te-tipo" className="label">Tipo</label>
            <select id="te-tipo" className="input" value={v.tipo ?? ""} onChange={(e) => set("tipo", e.target.value)}>
              <option value="">Sem tipo</option>
              {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="te-due" className="label">Vence em</label>
            <input id="te-due" type="date" className="input" value={v.due_date ?? ""} onChange={(e) => set("due_date", e.target.value)} disabled={task.deadlineLinked || bloqueado} />
          </div>
          <div>
            <label htmlFor="te-prio" className="label">Prioridade</label>
            <select id="te-prio" className="input" value={v.priority ?? "normal"} onChange={(e) => set("priority", e.target.value)}>
              <option value="baixa">Baixa</option><option value="normal">Normal</option><option value="alta">Alta</option>
            </select>
          </div>
          <div>
            <label htmlFor="te-proc" className="label">Processo</label>
            <select id="te-proc" className="input" value={v.process_id ?? ""} onChange={(e) => set("process_id", e.target.value)}>
              <option value="">Sem processo</option>
              {processos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="te-cli" className="label">Cliente</label>
            <select id="te-cli" className="input" value={v.client_id ?? ""} onChange={(e) => set("client_id", e.target.value)}>
              <option value="">Sem cliente</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="te-apoio" className="label">Apoio</label>
            <select id="te-apoio" className="input" value={v.apoio_id ?? ""} onChange={(e) => set("apoio_id", e.target.value)}>
              <option value="">Ninguém</option>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="te-pediu" className="label">Quem pediu</label>
            <select id="te-pediu" className="input" value={v.requested_by ?? ""} onChange={(e) => set("requested_by", e.target.value)}>
              <option value="">Não informado</option>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="te-rec" className="label">Repetir</label>
            <select id="te-rec" className="input" value={v.recorrencia ?? ""} onChange={(e) => set("recorrencia", e.target.value)} disabled={!v.due_date || bloqueado}>
              <option value="">Não repete</option>
              {RECORRENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <fieldset className="sm:col-span-2">
            <legend className="label">Etiquetas <span className="font-normal text-muted">({labels.length} de {MAX_LABELS_POR_TAREFA})</span></legend>
            {etiquetas.length === 0 ? <p className="hint">Nenhuma etiqueta criada ainda. Crie ao lançar uma tarefa.</p> : (
              <div className="flex flex-wrap gap-1.5">
                {etiquetas.map((l) => {
                  const on = labels.includes(l.id);
                  return (
                    <label key={l.id} className={`badge cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${on ? LABEL_CLASS[l.color] + " ring-2 ring-ink/30" : "border-line bg-sheet text-ink-2"}`}>
                      <input type="checkbox" className="sr-only" checked={on} disabled={!on && labels.length >= MAX_LABELS_POR_TAREFA}
                        onChange={(e) => set("labels", e.target.checked ? [...labels, l.id] : labels.filter((x) => x !== l.id))} />
                      {on ? "✓ " : ""}{l.name}
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>
          <div className="sm:col-span-2">
            <label htmlFor="te-desc" className="label">Detalhes</label>
            <textarea id="te-desc" rows={5} maxLength={4000} className="input" value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} />
            <p className="hint">{(v.description ?? "").length.toLocaleString("pt-BR")} de 4.000</p>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button className="btn-primary" disabled={!dirty || pending || bloqueado}>{pending ? "Salvando…" : "Salvar alterações"}</button>
          {dirty && !pending && <button type="button" className="btn-link" onClick={() => { setV(JSON.parse(base) as TaskInput); setMsg(null); }}>Desfazer</button>}
          {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
        </div>
      </form>

      <Checklist taskId={task.id} inicial={task.checklist} bloqueado={bloqueado} />

      <div className="flex flex-wrap items-start gap-2 border-t border-line pt-4">
        {task.archived
          ? <ActionButton action={() => archiveTask(task.id, false)} className="btn-ghost">Restaurar tarefa</ActionButton>
          : <ActionButton action={() => archiveTask(task.id, true)} className="btn-ghost" confirm="Arquivar esta tarefa? Ela sai do quadro e pode ser restaurada em Filtros › Ver arquivadas.">Arquivar tarefa</ActionButton>}
        {podeExcluir && !task.deadlineLinked && <DeleteTaskButton id={task.id} title={task.title} depoisHref={closeHref} />}
      </div>
    </div>
  );
}

/** Coluna da tarefa dentro da gaveta (mesma regra dos botões do cartão). */
function MoverTarefa({ id, col, cols }: { id: string; col: TaskCol; cols: { key: TaskCol; label: string }[] }) {
  const lista = cols.some((c) => c.key === col) ? cols : [...cols, { key: col, label: col }];
  const [destino, setDestino] = useState<TaskCol>(col);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <section aria-labelledby="te-col">
      <h3 id="te-col" className="eyebrow mb-2">Coluna</h3>
      <div className="flex flex-wrap gap-2">
        <label htmlFor="te-destino" className="sr-only">Mover para</label>
        <select id="te-destino" className="input w-auto" value={destino} onChange={(e) => setDestino(e.target.value as TaskCol)}>
          {lista.map((c) => <option key={c.key} value={c.key}>{c.label}{c.key === col ? " (atual)" : ""}</option>)}
        </select>
        <button type="button" className="btn-primary" disabled={destino === col || pending}
          onClick={() => { setMsg(null); start(async () => { const r = await moveTaskV2(id, destino); setMsg(r.ok ? { ok: true, text: "Movida." } : { ok: false, text: r.error }); }); }}>
          {pending ? "Movendo…" : "Mover"}
        </button>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-1 text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</p>}
    </section>
  );
}

function Checklist({ taskId, inicial, bloqueado }: { taskId: string; inicial: ChecklistItem[]; bloqueado: boolean }) {
  const [items, setItems] = useState(inicial);
  const [novo, setNovo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const salvar = (prox: ChecklistItem[]) => {
    const antes = items;
    setItems(prox); setErr(null);
    start(async () => {
      const r = await setChecklist(taskId, prox);
      if (!r.ok) { setItems(antes); setErr(r.error); }
    });
  };
  const feitos = items.filter((i) => i.done).length;
  return (
    <section aria-labelledby="ck-titulo">
      <h3 id="ck-titulo" className="eyebrow mb-2">Checklist {items.length > 0 && <span className="normal-case tracking-normal">· {feitos} de {items.length}</span>}</h3>
      {items.length === 0 && <p className="hint mb-2">Sem passos. Inclua abaixo o que precisa ser feito, um por vez.</p>}
      <ul className="space-y-1">
        {items.map((it) => (
          <li key={it.id} className="group flex items-start gap-2 rounded-lg px-1 py-1 hover:bg-sunken">
            <input type="checkbox" id={`ck-${it.id}`} className="mt-1" checked={it.done} disabled={bloqueado}
              onChange={(e) => salvar(items.map((x) => (x.id === it.id ? { ...x, done: e.target.checked } : x)))} />
            <label htmlFor={`ck-${it.id}`} className={`flex-1 text-sm ${it.done ? "text-muted line-through" : ""}`}>{it.text}</label>
            {!bloqueado && (
              <button type="button" className="text-muted hover:text-danger" aria-label={`Remover passo: ${it.text}`} onClick={() => salvar(items.filter((x) => x.id !== it.id))}>
                <Trash2 size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!bloqueado && items.length < MAX_CHECKLIST && (
        <form className="mt-2 flex gap-2" onSubmit={(e) => {
          e.preventDefault();
          const t = novo.trim().slice(0, 200);
          if (!t) return;
          const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
          salvar([...items, { id, text: t, done: false }]);
          setNovo("");
        }}>
          <label htmlFor="ck-novo" className="sr-only">Novo passo</label>
          <input id="ck-novo" className="input py-2" maxLength={200} placeholder="Novo passo" value={novo} onChange={(e) => setNovo(e.target.value)} />
          <button className="btn-ghost" disabled={!novo.trim() || pending}>Incluir</button>
        </form>
      )}
      {err && <p role="alert" className="mt-1 text-small text-danger">{err}</p>}
    </section>
  );
}
