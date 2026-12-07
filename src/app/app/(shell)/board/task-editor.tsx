"use client";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { ActionButton } from "@/components/app/action";
import { updateTaskV2, setChecklist, archiveTask, moveTaskV2, createLabel } from "../../_actions/board";
import { TIPOS_TAREFA, RECORRENCIAS, LABEL_COLORS, MAX_LABELS_POR_TAREFA, MAX_CHECKLIST, MAX_APOIOS, type ChecklistItem, type TaskInput, type TaskCol } from "./board-config";
import { ComboBox, DateField, LabelPicker, MemberMulti } from "./pickers";
import type { LabelChip } from "./task-card";
import type { Opcao } from "./new-task-form";
import { DeleteTaskButton } from "./delete-task";

export type TaskData = {
  id: string; title: string; description: string; tipo: string; assigned_to: string; apoio_id: string;
  /** Apoio (até MAX_APOIOS). */
  apoio_ids: string[];
  requested_by: string;
  due_date: string; priority: string; process_id: string; client_id: string; labels: string[]; recorrencia: string;
  checklist: ChecklistItem[]; archived: boolean; deadlineLinked: boolean;
};

/** Edição completa da tarefa dentro da gaveta, com checklist que salva a cada marcação. */
export function TaskEditor({ task, col, cols, membros, processos, clientes, etiquetas, podeExcluir = false, podeEditar = true, closeHref, hoje = "", amanha }: {
  /** Para os atalhos Hoje/Amanhã do vencimento. */
  hoje?: string; amanha?: string;
  task: TaskData; col: TaskCol; cols: { key: TaskCol; label: string }[]; membros: Opcao[]; processos: Opcao[]; clientes: Opcao[]; etiquetas: LabelChip[];
  /** Mostra "Excluir" (permissão tarefa.excluir). `closeHref`: para onde ir depois de excluir. */
  podeExcluir?: boolean; closeHref?: string;
  /** false: só leitura (função sem "tarefa.editar", ou tarefa de outra pessoa sem "tarefa.outros"). */
  podeEditar?: boolean;
}) {
  const inicial: TaskInput = {
    title: task.title, description: task.description, tipo: task.tipo, assigned_to: task.assigned_to, apoio_ids: task.apoio_ids,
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
  const bloqueado = task.archived || !podeEditar;
  // etiquetas criadas aqui mesmo (busca do "+ Adicionar etiqueta") entram na lista sem recarregar
  const [criadas, setCriadas] = useState<LabelChip[]>([]);
  const todasEtiquetas = [...etiquetas, ...criadas.filter((c) => !etiquetas.some((e) => e.id === c.id))];
  const [buscaProc, setBuscaProc] = useState(false);
  const [buscaCli, setBuscaCli] = useState(false);
  const opMembros = membros.map((m) => ({ id: m.id, label: m.nome }));
  const criarEtiqueta = async (nome: string) => {
    const existente = todasEtiquetas.find((e) => e.name.toLowerCase() === nome.toLowerCase());
    if (existente) { if (!labels.includes(existente.id)) set("labels", [...labels, existente.id]); return; }
    const cor = LABEL_COLORS[todasEtiquetas.length % LABEL_COLORS.length];
    const r = await createLabel(nome, cor);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setCriadas((c) => [...c, { id: r.id, name: nome, color: cor }]);
    set("labels", [...labels, r.id]);
  };

  return (
    <div className="space-y-6">
      {!podeEditar && (
        <p className="rounded-xl border border-line bg-sunken px-3 py-2 text-sm">Sua função no escritório não permite mudar esta tarefa. Fale com um(a) sócio(a).</p>
      )}
      {task.archived && podeEditar && (
        <p className="rounded-xl border border-warn/40 bg-warn-50 px-3 py-2 text-sm">Tarefa arquivada. Restaure para editar ou mover.</p>
      )}
      {task.deadlineLinked && (
        <p className="rounded-xl border border-line bg-sunken px-3 py-2 text-sm">Esta tarefa veio de um prazo. O prazo agora anda na aba Prazos; título e data seguem o prazo.</p>
      )}

      {podeEditar && !task.archived && !task.deadlineLinked && <MoverTarefa id={task.id} col={col} cols={cols} />}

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
            <ComboBox id="te-resp" label="Responsável" opcoes={opMembros} value={v.assigned_to || null} clearable placeholder="Sem responsável"
              emptyText="Ninguém da equipe com esse nome."
              onChange={(id) => { set("assigned_to", id ?? ""); if (id) set("apoio_ids", (v.apoio_ids ?? []).filter((x) => x !== id)); }} />
          </div>
          <div>
            <label htmlFor="te-tipo" className="label">Tipo</label>
            <select id="te-tipo" className="input" value={v.tipo ?? ""} onChange={(e) => set("tipo", e.target.value)}>
              <option value="">Sem tipo</option>
              {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div>
            <DateField id="te-due" label="Vence em" value={v.due_date ?? ""} hoje={hoje} amanha={amanha} disabled={task.deadlineLinked || bloqueado}
              onChange={(d) => { set("due_date", d); if (!d) set("recorrencia", ""); }} />
          </div>
          <div>
            <label htmlFor="te-prio" className="label">Prioridade</label>
            <select id="te-prio" className="input" value={v.priority ?? "normal"} onChange={(e) => set("priority", e.target.value)}>
              <option value="baixa">Baixa</option><option value="normal">Normal</option><option value="alta">Alta</option>
            </select>
          </div>
          <Ligacao id="te-proc" rotulo="Processo" vazio="Sem processo" opcoes={processos} value={v.process_id ?? ""} aberto={buscaProc} setAberto={setBuscaProc}
            placeholder="Busque pelas partes, cliente ou número" onChange={(id) => {
              set("process_id", id);
              const pr = processos.find((x) => x.id === id);
              if (pr?.clienteId && !v.client_id) set("client_id", pr.clienteId);
            }} />
          <Ligacao id="te-cli" rotulo="Cliente" vazio="Sem cliente" opcoes={clientes} value={v.client_id ?? ""} aberto={buscaCli} setAberto={setBuscaCli}
            placeholder="Busque pelo nome do cliente" onChange={(id) => set("client_id", id)} />
          <div>
            <MemberMulti id="te-apoio" label={<>Apoio <span className="font-normal text-muted">(até {MAX_APOIOS})</span></>} membros={membros}
              value={v.apoio_ids ?? []} max={MAX_APOIOS} excluir={[v.assigned_to]} onChange={(ids) => set("apoio_ids", ids)} />
          </div>
          <div>
            <ComboBox id="te-pediu" label="Quem pediu" opcoes={opMembros} value={v.requested_by || null} clearable placeholder="Não informado"
              emptyText="Ninguém da equipe com esse nome." onChange={(id) => set("requested_by", id ?? "")} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="te-rec" className="label">Repetir</label>
            <select id="te-rec" className="input" value={v.recorrencia ?? ""} onChange={(e) => set("recorrencia", e.target.value)} disabled={!v.due_date || bloqueado}>
              <option value="">Não repete</option>
              {RECORRENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <p className="label">Etiquetas <span className="font-normal text-muted">({labels.length} de {MAX_LABELS_POR_TAREFA})</span></p>
            <LabelPicker id="te-etq" etiquetas={todasEtiquetas} selecionadas={labels} max={MAX_LABELS_POR_TAREFA} desabilitado={bloqueado}
              onToggle={(id) => set("labels", labels.includes(id) ? labels.filter((x) => x !== id) : [...labels, id])}
              onCriar={criarEtiqueta} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="te-desc" className="label">Detalhes</label>
            <textarea id="te-desc" rows={5} maxLength={4000} className="input" value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} />
            <p className="hint">{(v.description ?? "").length.toLocaleString("pt-BR")} de 4.000</p>
          </div>
        </fieldset>
        {podeEditar && <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button className="btn-primary" disabled={!dirty || pending || bloqueado}>{pending ? "Salvando…" : "Salvar alterações"}</button>
          {dirty && !pending && <button type="button" className="btn-link" onClick={() => { setV(JSON.parse(base) as TaskInput); setMsg(null); }}>Desfazer</button>}
          {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
        </div>}
      </form>

      <Checklist taskId={task.id} inicial={task.checklist} bloqueado={bloqueado} />

      <div className="flex flex-wrap items-start gap-2 border-t border-line pt-4">
        {!podeEditar ? null : task.archived
          ? <ActionButton action={() => archiveTask(task.id, false)} className="btn-ghost">Restaurar tarefa</ActionButton>
          : <ActionButton action={() => archiveTask(task.id, true)} className="btn-ghost" confirm="Arquivar esta tarefa? Ela sai do quadro e pode ser restaurada em Filtros › Arquivadas.">Arquivar tarefa</ActionButton>}
        {podeExcluir && !task.deadlineLinked && <DeleteTaskButton id={task.id} title={task.title} depoisHref={closeHref} />}
      </div>
    </div>
  );
}

/** Processo ou cliente ligado: mostra o escolhido (com "Trocar" e "Tirar") ou a busca, com "Voltar". */
function Ligacao({ id, rotulo, vazio, opcoes, value, onChange, aberto, setAberto, placeholder }: {
  id: string; rotulo: string; vazio: string; opcoes: Opcao[]; value: string; onChange: (id: string) => void;
  aberto: boolean; setAberto: (v: boolean) => void; placeholder: string;
}) {
  const atual = opcoes.find((o) => o.id === value);
  if (aberto) {
    return (
      <div>
        <ComboBox id={id} label={rotulo} autoFocus opcoes={opcoes.map((o) => ({ id: o.id, label: o.nome, sub: o.sub, busca: o.busca }))} value={value || null}
          placeholder={placeholder} emptyText="Nada encontrado." onEscapeVazio={() => setAberto(false)}
          onChange={(v) => { onChange(v ?? ""); setAberto(false); }}
          extra={<button type="button" className="btn-link text-small" onClick={() => setAberto(false)}>Voltar</button>} />
      </div>
    );
  }
  return (
    <div>
      <p className="label">{rotulo}</p>
      <div className="flex min-h-10 flex-wrap items-center gap-2">
        <span className={`min-w-0 flex-1 truncate text-sm ${atual ? "text-ink" : "text-muted"}`} title={atual?.sub ?? undefined}>{atual ? atual.nome : value ? "Fora da lista" : vazio}</span>
        <button type="button" className="btn-link text-small" onClick={() => setAberto(true)}>{value ? "Trocar" : <><span aria-hidden>+ </span>{rotulo}</>}</button>
        {value && <button type="button" className="btn-link text-small" onClick={() => onChange("")} aria-label={`Tirar o ${rotulo.toLowerCase()}`}>Tirar</button>}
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
              <button type="button" className="-my-1.5 grid size-10 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-danger sm:my-0 sm:size-7" aria-label={`Remover passo: ${it.text}`} onClick={() => salvar(items.filter((x) => x.id !== it.id))}>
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
