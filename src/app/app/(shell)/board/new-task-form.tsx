"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Sparkles, X } from "lucide-react";
import { createTaskV2 } from "../../_actions/board";
import {
  TIPOS_TAREFA, RECORRENCIAS, LABEL_CLASS, MAX_LABELS_POR_TAREFA, sugerirModelo, type Template,
} from "./board-config";
import type { LabelChip } from "./task-card";

export type Opcao = { id: string; nome: string };

/**
 * Nova tarefa: o essencial à vista (o quê, responsável, tipo, vencimento, processo/cliente)
 * e "Mais opções" com detalhes, prioridade, etiquetas, apoio, quem pediu, checklist e repetição.
 * Esc fecha (pergunta antes de descartar o que foi digitado).
 */
export function NewTaskForm({ open: abertoInicial, userId, hoje, amanha, membros, processos, clientes, etiquetas, modelos, abrirBase }: {
  open: boolean; userId: string; hoje: string; amanha: string; membros: Opcao[]; processos: Opcao[]; clientes: Opcao[];
  etiquetas: LabelChip[]; modelos: Template[]; abrirBase: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const formRef = useRef<HTMLFormElement>(null);
  const tituloRef = useRef<HTMLInputElement>(null);
  const [aberto, setAberto] = useState(abertoInicial);
  const [dirty, setDirty] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [due, setDue] = useState("");
  const [detalhes, setDetalhes] = useState("");
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [novas, setNovas] = useState<string[]>([]);
  const [novaTxt, setNovaTxt] = useState("");
  const [checklist, setChecklist] = useState("");
  const [modeloId, setModeloId] = useState("");
  const [rec, setRec] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => { if (aberto) tituloRef.current?.focus(); }, [aberto]);
  // ?novo=1 chegando por navegação no cliente (menu, atalho, "Nova tarefa" do estado vazio): o formulário já está montado
  useEffect(() => { if (abertoInicial) setAberto(true); }, [abertoInicial]);
  /** Tira o ?novo=1 da URL, para que um novo pedido de "Nova tarefa" volte a abrir o formulário. */
  const semNovo = () => {
    if (!searchParams.has("novo")) return;
    const p = new URLSearchParams(searchParams.toString());
    p.delete("novo");
    router.replace(`/app/board?${p.toString()}`, { scroll: false });
  };

  const totalEtiquetas = marcadas.length + novas.length;
  const sugestao = !modeloId && !checklist.trim() ? sugerirModelo(titulo, modelos) : null;

  const limpar = () => {
    formRef.current?.reset();
    setTitulo(""); setDue(""); setDetalhes(""); setMarcadas([]); setNovas([]); setNovaTxt(""); setChecklist(""); setModeloId(""); setRec("");
    setDirty(false);
  };
  const fechar = () => {
    if (dirty && !window.confirm("Descartar o que foi digitado?")) return;
    limpar(); setMsg(null); setAberto(false); semNovo();
  };
  const usarModelo = (id: string) => {
    setModeloId(id);
    const m = modelos.find((x) => x.id === id);
    if (m) setChecklist(m.steps.join("\n"));
    setDirty(true);
  };
  const addNova = () => {
    const n = novaTxt.trim().slice(0, 30);
    if (!n) return;
    if (totalEtiquetas >= MAX_LABELS_POR_TAREFA) { setMsg({ ok: false, text: `Até ${MAX_LABELS_POR_TAREFA} etiquetas por tarefa.` }); return; }
    const existente = etiquetas.find((e) => e.name.toLowerCase() === n.toLowerCase());
    if (existente) { if (!marcadas.includes(existente.id)) setMarcadas([...marcadas, existente.id]); }
    else if (!novas.some((x) => x.toLowerCase() === n.toLowerCase())) setNovas([...novas, n]);
    setNovaTxt(""); setDirty(true);
  };

  if (!aberto) {
    return (
      <button type="button" className="btn-primary" onClick={() => setAberto(true)} aria-expanded="false" aria-controls="nova-tarefa">
        <Plus size={16} aria-hidden /> Nova tarefa
      </button>
    );
  }

  return (
    <form id="nova-tarefa" ref={formRef} className="card p-5" aria-labelledby="nova-tarefa-titulo" data-dirty={dirty ? "true" : undefined}
      onChange={() => setDirty(true)}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fechar(); } }}
      onSubmit={(e) => {
        e.preventDefault();
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const abrir = submitter?.value === "abrir";
        const fd = new FormData(e.currentTarget);
        setMsg(null);
        start(async () => {
          const r = await createTaskV2(fd);
          if (!r.ok) {
            setMsg({ ok: false, text: r.error });
            if (r.field) formRef.current?.querySelector<HTMLElement>(`[name="${r.field}"]`)?.focus();
            return;
          }
          limpar();
          if (abrir) { setAberto(false); router.push(`${abrirBase}${r.id}`, { scroll: false }); }
          else { setMsg({ ok: true, text: "Tarefa criada." }); tituloRef.current?.focus(); }
        });
      }}>
      <div className="mb-3 flex items-center justify-between">
        <h2 id="nova-tarefa-titulo" className="text-heading text-ink">Nova tarefa</h2>
        <button type="button" className="btn-ghost px-2 py-1" aria-label="Fechar formulário" onClick={fechar}><X size={16} /></button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="nt-title" className="label">O que precisa ser feito</label>
          <input id="nt-title" ref={tituloRef} name="title" required minLength={2} maxLength={200} className="input" value={titulo}
            onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Ligar para o cliente sobre a audiência" />
        </div>
        <div>
          <label htmlFor="nt-resp" className="label">Responsável</label>
          <select id="nt-resp" name="assigned_to" className="input" defaultValue={userId}>
            {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.nome} (você)` : m.nome}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="nt-tipo" className="label">Tipo</label>
          <select id="nt-tipo" name="tipo" className="input" defaultValue="">
            <option value="">Sem tipo</option>
            {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="nt-due" className="label">Vence em</label>
          <div className="flex gap-1">
            <input id="nt-due" name="due_date" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
            <button type="button" className={`btn-ghost px-2.5 ${due === hoje ? "border-ink" : ""}`} aria-pressed={due === hoje} onClick={() => { setDue(hoje); setDirty(true); }}>Hoje</button>
            <button type="button" className={`btn-ghost px-2.5 ${due === amanha ? "border-ink" : ""}`} aria-pressed={due === amanha} onClick={() => { setDue(amanha); setDirty(true); }}>Amanhã</button>
          </div>
        </div>
        <div>
          <label htmlFor="nt-proc" className="label">Processo</label>
          <select id="nt-proc" name="process_id" className="input" defaultValue="">
            <option value="">Sem processo</option>
            {processos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="nt-cli" className="label">Cliente</label>
          <select id="nt-cli" name="client_id" className="input" defaultValue="">
            <option value="">Sem cliente</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
      </div>

      <details className="mt-4 rounded-xl border border-line">
        <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">Mais opções</summary>
        <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="nt-desc" className="label">Detalhes</label>
            <textarea id="nt-desc" name="description" rows={3} maxLength={4000} className="input" value={detalhes} onChange={(e) => setDetalhes(e.target.value)} aria-describedby="nt-desc-cont" />
            <p id="nt-desc-cont" className="hint">{detalhes.length.toLocaleString("pt-BR")} de 4.000</p>
          </div>
          <div>
            <label htmlFor="nt-prio" className="label">Prioridade</label>
            <select id="nt-prio" name="priority" className="input" defaultValue="normal">
              <option value="baixa">Baixa</option><option value="normal">Normal</option><option value="alta">Alta</option>
            </select>
          </div>
          <div>
            <label htmlFor="nt-rec" className="label">Repetir</label>
            <select id="nt-rec" name="recorrencia" className="input" value={rec} onChange={(e) => setRec(e.target.value)} disabled={!due} aria-describedby="nt-rec-hint">
              <option value="">Não repete</option>
              {RECORRENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <p id="nt-rec-hint" className="hint">{due ? "Ao concluir, a próxima é criada sozinha." : "Informe o vencimento para repetir."}</p>
          </div>
          <div>
            <label htmlFor="nt-apoio" className="label">Apoio</label>
            <select id="nt-apoio" name="apoio_id" className="input" defaultValue="">
              <option value="">Ninguém</option>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="nt-pediu" className="label">Quem pediu</label>
            <select id="nt-pediu" name="requested_by" className="input" defaultValue="">
              <option value="">Não informado</option>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </div>

          <fieldset className="sm:col-span-2">
            <legend className="label">Etiquetas <span className="font-normal text-muted">({totalEtiquetas} de {MAX_LABELS_POR_TAREFA})</span></legend>
            <div className="flex flex-wrap gap-1.5">
              {etiquetas.map((l) => {
                const on = marcadas.includes(l.id);
                return (
                  <label key={l.id} className={`badge cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${on ? LABEL_CLASS[l.color] + " ring-2 ring-ink/30" : "border-line bg-sheet text-ink-2"}`}>
                    <input type="checkbox" name="labels" value={l.id} className="sr-only" checked={on}
                      disabled={!on && totalEtiquetas >= MAX_LABELS_POR_TAREFA}
                      onChange={(e) => setMarcadas(e.target.checked ? [...marcadas, l.id] : marcadas.filter((x) => x !== l.id))} />
                    {on ? "✓ " : ""}{l.name}
                  </label>
                );
              })}
              {novas.map((n) => (
                <span key={n} className="badge border-ink/30 bg-sunken text-ink">
                  <input type="hidden" name="new_label" value={n} />
                  {n} <span className="text-muted">(nova)</span>
                  <button type="button" aria-label={`Remover etiqueta ${n}`} className="text-muted hover:text-ink" onClick={() => setNovas(novas.filter((x) => x !== n))}><X size={12} /></button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <label htmlFor="nt-nova" className="sr-only">Nova etiqueta</label>
              <input id="nt-nova" className="input py-2" maxLength={30} placeholder="Criar etiqueta" value={novaTxt}
                onChange={(e) => setNovaTxt(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addNova(); } }} />
              <button type="button" className="btn-ghost" onClick={addNova} disabled={!novaTxt.trim() || totalEtiquetas >= MAX_LABELS_POR_TAREFA}>Adicionar</button>
            </div>
          </fieldset>

          <div className="sm:col-span-2">
            <label htmlFor={modelos.length > 0 ? "nt-modelo" : "nt-checklist"} className="label">Checklist</label>
            {modelos.length > 0 && (
              <select id="nt-modelo" className="input mb-2" value={modeloId} onChange={(e) => usarModelo(e.target.value)} aria-label="Modelo de checklist">
                <option value="">Sem modelo</option>
                {modelos.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            )}
            {sugestao && (
              <button type="button" className="mb-2 inline-flex items-center gap-1 rounded-lg bg-info-50 px-2 py-1 text-xs" onClick={() => usarModelo(sugestao.id)}>
                <Sparkles size={12} aria-hidden /> Usar o modelo “{sugestao.name}”
              </button>
            )}
            <textarea id="nt-checklist" name="checklist" rows={4} className="input" value={checklist} onChange={(e) => setChecklist(e.target.value)}
              placeholder={"Um passo por linha\nEx.: Pedir documentos ao cliente"} aria-label="Passos do checklist, um por linha" />
          </div>
        </div>
      </details>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="submit" name="intent" value="criar" className="btn-primary" disabled={pending}>{pending ? "Salvando…" : "Criar tarefa"}</button>
        <button type="submit" name="intent" value="abrir" className="btn-ghost" disabled={pending}>Criar e abrir</button>
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </form>
  );
}
