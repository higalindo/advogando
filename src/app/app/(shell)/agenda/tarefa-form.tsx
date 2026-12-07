"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Sparkles, X } from "lucide-react";
import { createTaskV2 } from "../../_actions/board";
import { TIPOS_TAREFA, RECORRENCIAS, LABEL_CLASS, MAX_LABELS_POR_TAREFA, MAX_APOIOS, sugerirModelo, type Template, type LabelColor } from "../board/board-config";
import { ClienteCombobox } from "../processos/cliente-combobox";
import { DatePicker, type FeriadoDia } from "@/components/app/date-picker";
import { ProcessoCombobox, acharProcesso, type ProcessoOpcao } from "./processo-combobox";
import { useRascunho, AvisoRascunho, chaveRascunho } from "./rascunho";

type Opcao = { id: string; label: string };
export type EtiquetaOpcao = { id: string; name: string; color: LabelColor };

type Campos = {
  title: string; assignedTo: string; tipo: string; due: string; processId: string; clientId: string; detalhes: string;
  priority: string; marcadas: string[]; novas: string[]; apoios: string[]; pediu: string; checklist: string; modeloId: string; rec: string;
};

/**
 * Nova tarefa sem sair da Agenda: o quê, responsável, tipo, vencimento (Hoje/Amanhã), processo e cliente;
 * "Mais opções" com detalhes, prioridade, etiquetas, apoio, quem pediu, checklist e repetição.
 * Usa a mesma ação do Board (createTaskV2) e guarda o rascunho no navegador.
 */
export function TarefaForm({ userId, hoje, amanha, membros, processos, clientes, etiquetas, modelos, defaults = {}, doneBase, feriados = [], onCancel }: {
  userId: string; hoje: string; amanha: string; membros: Opcao[]; processos: ProcessoOpcao[]; clientes: Opcao[] | null;
  etiquetas: EtiquetaOpcao[]; modelos: Template[];
  defaults?: { due?: string; processId?: string | null };
  /** base da URL após criar (volta para a Agenda no dia do vencimento) */
  doneBase: string;
  feriados?: FeriadoDia[];
  onCancel: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const tituloRef = useRef<HTMLInputElement>(null);
  const [dirty, setDirty] = useState(false);
  const [novaTxt, setNovaTxt] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();

  const inicial = (): Campos => ({
    title: "", assignedTo: userId, tipo: TIPOS_TAREFA.some(([k]) => k === "outro") ? "outro" : "", due: defaults.due ?? hoje, processId: defaults.processId ?? "", clientId: "", detalhes: "",
    priority: "normal", marcadas: [], novas: [], apoios: [], pediu: userId, checklist: "", modeloId: "", rec: "",
  });
  const [c, setC] = useState<Campos>(inicial);
  const set = <K extends keyof Campos>(k: K, v: Campos[K]) => { setC((o) => ({ ...o, [k]: v })); setDirty(true); setMsg(null); };
  const { retomado, limpar } = useRascunho<Campos>(chaveRascunho(userId, "tarefa"), c, dirty, (v) => {
    // Processo e data vindos da URL / do clique na grade valem mais que os do rascunho.
    setC((o) => ({ ...o, ...v,
      due: defaults.due ? o.due : (v.due ?? o.due),
      processId: defaults.processId ? o.processId : v.processId && !acharProcesso(processos, v.processId) ? o.processId : (v.processId ?? o.processId),
      clientId: v.clientId && !(clientes ?? []).some((x) => x.id === v.clientId) ? o.clientId : (v.clientId ?? o.clientId),
      assignedTo: v.assignedTo && membros.some((m) => m.id === v.assignedTo) ? v.assignedTo : o.assignedTo,
      pediu: v.pediu && !membros.some((m) => m.id === v.pediu) ? o.pediu : (v.pediu ?? o.pediu),
      marcadas: Array.isArray(v.marcadas) ? v.marcadas.filter((id) => etiquetas.some((e) => e.id === id)) : o.marcadas, novas: Array.isArray(v.novas) ? v.novas : o.novas, apoios: Array.isArray(v.apoios) ? v.apoios.filter((id) => membros.some((m) => m.id === id)).slice(0, MAX_APOIOS) : o.apoios }));
    setDirty(true);
  });
  const recomecar = () => { limpar(); setC(inicial()); setDirty(false); setMsg(null); };

  useEffect(() => { tituloRef.current?.focus({ preventScroll: true }); }, []);

  const totalEtiquetas = c.marcadas.length + c.novas.length;
  const sugestao = !c.modeloId && !c.checklist.trim() ? sugerirModelo(c.title, modelos) : null;
  const usarModelo = (id: string) => {
    const m = modelos.find((x) => x.id === id);
    setC((o) => ({ ...o, modeloId: id, checklist: m ? m.steps.join("\n") : o.checklist }));
    setDirty(true);
  };
  const addNova = () => {
    const n = novaTxt.trim().slice(0, 30);
    if (!n) return;
    if (totalEtiquetas >= MAX_LABELS_POR_TAREFA) { setMsg({ ok: false, text: `Até ${MAX_LABELS_POR_TAREFA} etiquetas por tarefa.` }); return; }
    const existente = etiquetas.find((e) => e.name.toLowerCase() === n.toLowerCase());
    if (existente) { if (!c.marcadas.includes(existente.id)) set("marcadas", [...c.marcadas, existente.id]); }
    else if (!c.novas.some((x) => x.toLowerCase() === n.toLowerCase())) set("novas", [...c.novas, n]);
    setNovaTxt("");
  };
  const procuradas = novaTxt.trim() ? etiquetas.filter((e) => e.name.toLowerCase().includes(novaTxt.trim().toLowerCase()) && !c.marcadas.includes(e.id)) : [];

  return (
    <form ref={formRef} className="grid gap-3" noValidate
      onChange={() => setDirty(true)}
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const abrir = submitter?.value === "abrir";
        const fd = new FormData(e.currentTarget);
        if (!c.due) fd.delete("recorrencia");
        setMsg(null);
        start(async () => {
          let r: Awaited<ReturnType<typeof createTaskV2>>;
          try { r = await createTaskV2(fd); } catch { setMsg({ ok: false, text: "Não foi possível criar. Confira a conexão e tente de novo." }); return; }
          if (!r.ok) {
            setMsg({ ok: false, text: r.error, field: r.field });
            if (r.field) formRef.current?.querySelector<HTMLElement>(`[name="${r.field}"]`)?.focus();
            return;
          }
          setDirty(false);
          limpar();
          if (abrir) router.push(`/app/board?tab=tarefas&meus=0&card=t.${r.id}`);
          else router.push(`${doneBase}${doneBase.includes("?") ? "&" : "?"}${new URLSearchParams(c.due ? { d: c.due } : {})}`, { scroll: false });
        });
      }}>
      {retomado && <AvisoRascunho onReset={recomecar} />}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm sm:col-span-2">
          <span className="label">O que precisa ser feito</span>
          <input ref={tituloRef} name="title" required minLength={2} maxLength={200} className="input" value={c.title}
            onChange={(e) => set("title", e.target.value)} placeholder="Ex.: pedir ao cliente o extrato do FGTS" aria-describedby={`${uid}-tit-hint`} />
          <p id={`${uid}-tit-hint`} className="hint">Além disto, só o responsável é obrigatório; o resto pode ficar para depois.</p>
        </label>
        <label className="text-sm">
          <span className="label">Responsável</span>
          <select name="assigned_to" className="input" value={c.assignedTo} onChange={(e) => { const v = e.target.value; setC((o) => ({ ...o, assignedTo: v, apoios: o.apoios.filter((x) => x !== v) })); setDirty(true); }}>
            {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.label} (você)` : m.label}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="label">Tipo</span>
          <select name="tipo" className="input" value={c.tipo} onChange={(e) => set("tipo", e.target.value)}>
            <option value="">Sem tipo</option>
            {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className="text-sm sm:col-span-2">
          <label className="label" htmlFor={`${uid}-due`}>Vence (opcional)</label>
          <div className="flex flex-wrap items-start gap-1">
            <div className="min-w-0 flex-1"><DatePicker id={`${uid}-due`} name="due_date" label="Vence" value={c.due} onChange={(v) => set("due", v)} feriados={feriados} /></div>
            <button type="button" className={`btn-ghost px-2.5 ${c.due === hoje ? "border-ink bg-sunken" : ""}`} aria-pressed={c.due === hoje} onClick={() => set("due", hoje)}>Hoje</button>
            <button type="button" className={`btn-ghost px-2.5 ${c.due === amanha ? "border-ink bg-sunken" : ""}`} aria-pressed={c.due === amanha} onClick={() => set("due", amanha)}>Amanhã</button>
            {c.due && <button type="button" className="btn-link px-1 py-2 text-small" onClick={() => set("due", "")}>Sem data</button>}
          </div>
        </div>
        <div className="text-sm">
          <ProcessoCombobox processos={processos} value={c.processId} onChange={(v) => set("processId", v)} label="Ligada ao processo (opcional)" />
        </div>
        {clientes ? (
          <div className="text-sm">
            <ClienteCombobox clients={clientes.map((x) => ({ id: x.id, name: x.label }))} value={c.clientId} onChange={(v) => set("clientId", v)}
              id={`${uid}-cli`} label="Ligada ao cliente (opcional)" />
          </div>
        ) : null}
      </div>

      <details className="rounded-xl border border-line">
        <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">Mais opções</summary>
        <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2">
          <div className="text-sm sm:col-span-2">
            <label htmlFor={`${uid}-desc`} className="label">Detalhes (opcional)</label>
            <textarea id={`${uid}-desc`} name="description" rows={3} maxLength={4000} className="input" value={c.detalhes} onChange={(e) => set("detalhes", e.target.value)} aria-describedby={`${uid}-desc-cont`} />
            <p id={`${uid}-desc-cont`} className="hint">{c.detalhes.length.toLocaleString("pt-BR")} de 4.000</p>
          </div>
          <label className="text-sm">
            <span className="label">Prioridade</span>
            <select name="priority" className="input" value={c.priority} onChange={(e) => set("priority", e.target.value)} aria-describedby={`${uid}-prio-hint`}>
              <option value="baixa">Baixa</option><option value="normal">Normal</option><option value="alta">Alta</option>
            </select>
            <p id={`${uid}-prio-hint`} className="hint">Prazo já mostra a urgência pela cor; alta é para o que não pode esperar.</p>
          </label>
          <label className="text-sm">
            <span className="label">Repetir (opcional)</span>
            <select name="recorrencia" className="input" value={c.rec} onChange={(e) => set("rec", e.target.value)} disabled={!c.due}>
              <option value="">Não</option>
              {RECORRENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <p className="hint">{c.due ? "Ao concluir, a próxima é criada sozinha." : "Informe o vencimento para repetir."}</p>
          </label>
          <fieldset className="text-sm">
            <legend className="label">Apoio <span className="font-normal text-muted">(até {MAX_APOIOS}, opcional)</span></legend>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-line px-2.5 py-2">
              {membros.filter((m) => m.id !== c.assignedTo).map((m) => {
                const on = c.apoios.includes(m.id);
                return (
                  <label key={m.id} className={`flex items-center gap-2 ${!on && c.apoios.length >= MAX_APOIOS ? "text-muted" : ""}`}>
                    <input type="checkbox" name="apoio_ids" value={m.id} className="size-4" checked={on} disabled={!on && c.apoios.length >= MAX_APOIOS}
                      onChange={(e) => set("apoios", e.target.checked ? [...c.apoios, m.id] : c.apoios.filter((x) => x !== m.id))} />
                    {m.label}
                  </label>
                );
              })}
              {membros.length <= 1 && <p className="text-caption text-muted">Só você na equipe por enquanto.</p>}
            </div>
          </fieldset>
          <label className="text-sm">
            <span className="label">Quem pediu (opcional)</span>
            <select name="requested_by" className="input" value={c.pediu} onChange={(e) => set("pediu", e.target.value)}>
              <option value="">Não informado</option>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.label} (você)` : m.label}</option>)}
            </select>
            <p className="hint">Mude quando estiver lançando a pedido de outra pessoa.</p>
          </label>

          <fieldset className="text-sm sm:col-span-2">
            <legend className="label">Etiquetas <span className="font-normal text-muted">({totalEtiquetas} de {MAX_LABELS_POR_TAREFA})</span></legend>
            <div className="flex flex-wrap gap-1.5">
              {etiquetas.map((l) => {
                const on = c.marcadas.includes(l.id);
                return (
                  <label key={l.id} className={`badge cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${on ? LABEL_CLASS[l.color] + " ring-2 ring-ink/30" : "border-line bg-sheet text-ink-2"}`}>
                    <input type="checkbox" name="labels" value={l.id} className="sr-only" checked={on}
                      disabled={!on && totalEtiquetas >= MAX_LABELS_POR_TAREFA}
                      onChange={(e) => set("marcadas", e.target.checked ? [...c.marcadas, l.id] : c.marcadas.filter((x) => x !== l.id))} />
                    {on ? "✓ " : ""}{l.name}
                  </label>
                );
              })}
              {c.novas.map((n) => (
                <span key={n} className="badge border-ink/30 bg-sunken text-ink">
                  <input type="hidden" name="new_label" value={n} />
                  {n} <span className="text-muted">(nova)</span>
                  <button type="button" aria-label={`Remover etiqueta ${n}`} className="text-muted hover:text-ink" onClick={() => set("novas", c.novas.filter((x) => x !== n))}><X size={12} /></button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <label htmlFor={`${uid}-nova`} className="sr-only">Buscar ou criar etiqueta</label>
              <input id={`${uid}-nova`} className="input py-2" maxLength={30} placeholder="Buscar ou criar etiqueta" value={novaTxt}
                onChange={(e) => setNovaTxt(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addNova(); } }} />
              <button type="button" className="btn-ghost" onClick={addNova} disabled={!novaTxt.trim() || totalEtiquetas >= MAX_LABELS_POR_TAREFA}>Adicionar</button>
            </div>
            {novaTxt.trim() && (
              <p className="hint">{procuradas.length ? <>Já existe: {procuradas.slice(0, 5).map((e) => e.name).join(", ")}. Enter marca a de mesmo nome.</> : "Nenhuma etiqueta com esse nome. Enter cria uma nova."}</p>
            )}
          </fieldset>

          <div className="text-sm sm:col-span-2">
            <label htmlFor={modelos.length > 0 ? `${uid}-modelo` : `${uid}-checklist`} className="label">Checklist (opcional)</label>
            {modelos.length > 0 && (
              <select id={`${uid}-modelo`} className="input mb-2" value={c.modeloId} onChange={(e) => usarModelo(e.target.value)} aria-label="Modelo de checklist">
                <option value="">Sem modelo</option>
                {modelos.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            )}
            {sugestao && (
              <button type="button" className="mb-2 inline-flex items-center gap-1 rounded-lg bg-info-50 px-2 py-1 text-xs" onClick={() => usarModelo(sugestao.id)}>
                <Sparkles size={12} aria-hidden /> Usar o modelo “{sugestao.name}”
              </button>
            )}
            <textarea id={`${uid}-checklist`} name="checklist" rows={3} className="input" value={c.checklist} onChange={(e) => set("checklist", e.target.value)}
              placeholder={"Um passo por linha\nEx.: pedir documentos ao cliente"} aria-label="Passos do checklist, um por linha" />
          </div>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" name="intent" value="criar" className="btn-primary" disabled={pending}>{pending ? "Salvando…" : "Criar tarefa"}</button>
        <button type="submit" name="intent" value="abrir" className="btn-ghost" disabled={pending}>Criar e abrir</button>
        <button type="button" className="btn-ghost" disabled={pending} onClick={onCancel}>Cancelar</button>
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
