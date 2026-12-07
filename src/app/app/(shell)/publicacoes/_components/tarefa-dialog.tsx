"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { FileText, Folder, Plus, User, X } from "lucide-react";
import { criarTarefaDaPublicacao, opcoesTarefa, type OpcoesTarefa } from "@/app/app/_actions/publicacoes";
import { TIPOS_TAREFA, RECORRENCIAS, LABEL_CLASS, MAX_LABELS_POR_TAREFA, MAX_APOIOS, isLabelColor } from "../../board/board-config";
import { Modal } from "./modal";
import { mostrarToast } from "./toast";

type Membro = { id: string; nome: string };
type Ref = { id: string; nome: string };

const MAX_DETALHES = 4000;

/** Hoje e amanhã no fuso de Brasília (aaaa-mm-dd). */
function hojeEAmanha() {
  const fmt = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const agora = new Date();
  return { hoje: fmt(agora), amanha: fmt(new Date(agora.getTime() + 86_400_000)) };
}

/**
 * Nova tarefa a partir da publicação (ou do processo, na gaveta). Uma tarefa tem responsável e data;
 * o resto é opcional. À vista: o que fazer, responsável, tipo, vencimento (Hoje/Amanhã) e "Ligada a"
 * (publicação, processo e cliente). Em "Mais opções": detalhes, prioridade alta, etiquetas, apoio,
 * quem pediu, modelo de checklist e repetição. "Criar e abrir" leva para a tarefa no Board.
 */
export function TarefaDialog({ pubId, pubRotulo, tituloSugerido, membros, eu, processo, cliente, onClose }: {
  /** null: tarefa sem publicação (gaveta do processo) */
  pubId: string | null;
  /** Rótulo do chip "Publicação: <ato>" */
  pubRotulo?: string | null;
  tituloSugerido: string;
  membros: Membro[];
  eu: string;
  processo?: Ref | null;
  cliente?: Ref | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const { hoje, amanha } = hojeEAmanha();
  const [titulo, setTitulo] = useState(tituloSugerido.slice(0, 200));
  const [quem, setQuem] = useState(eu);
  const [tipo, setTipo] = useState("");
  const [data, setData] = useState("");
  const [comPub, setComPub] = useState(!!pubId);
  const [proc, setProc] = useState<Ref | null>(processo ?? null);
  const [cli, setCli] = useState<Ref | null>(cliente ?? null);
  const [escolhendo, setEscolhendo] = useState<"processo" | "cliente" | null>(null);
  const [detalhes, setDetalhes] = useState("");
  const [alta, setAlta] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const [novas, setNovas] = useState<string[]>([]);
  const [novaTxt, setNovaTxt] = useState("");
  const [apoios, setApoios] = useState<string[]>([]);
  const [pediu, setPediu] = useState(eu);
  const [modelo, setModelo] = useState("");
  const [rec, setRec] = useState("");
  const [opcoes, setOpcoes] = useState<OpcoesTarefa | null>(null);
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);

  // Listas (processos, clientes, etiquetas, modelos) só quando o formulário abre
  useEffect(() => {
    let vivo = true;
    opcoesTarefa().then((r) => { if (vivo) setOpcoes(r.ok ? r.opcoes : { processos: [], clientes: [], etiquetas: [], modelos: [] }); })
      .catch(() => { if (vivo) setOpcoes({ processos: [], clientes: [], etiquetas: [], modelos: [] }); });
    return () => { vivo = false; };
  }, []);

  const totalEtiquetas = labels.length + novas.length;
  const nomeMembro = (id: string) => (id === eu ? "Você" : membros.find((m) => m.id === id)?.nome ?? "Membro da equipe");
  const opcoesMembro = (vazio?: string) => (
    <>
      {vazio && <option value="">{vazio}</option>}
      {membros.map((m) => <option key={m.id} value={m.id}>{m.id === eu ? `${m.nome} (você)` : m.nome}</option>)}
      {!membros.some((m) => m.id === eu) && <option value={eu}>Você</option>}
    </>
  );

  const addNova = () => {
    const n = novaTxt.trim().slice(0, 30);
    if (!n) return;
    if (totalEtiquetas >= MAX_LABELS_POR_TAREFA) { setErr({ text: `Até ${MAX_LABELS_POR_TAREFA} etiquetas por tarefa.`, field: "labels" }); return; }
    const existente = opcoes?.etiquetas.find((e) => e.nome.toLowerCase() === n.toLowerCase());
    if (existente) { if (!labels.includes(existente.id)) setLabels([...labels, existente.id]); }
    else if (!novas.some((x) => x.toLowerCase() === n.toLowerCase())) setNovas([...novas, n]);
    setNovaTxt("");
  };

  const enviar = (abrir: boolean) => {
    setErr(null);
    const modeloPassos = opcoes?.modelos.find((m) => m.id === modelo)?.passos ?? [];
    start(async () => {
      const r = await criarTarefaDaPublicacao(pubId, {
        title: titulo, due_date: data || null, assigned_to: quem || null, tipo: tipo || null,
        description: detalhes, priority: alta ? "alta" : "normal", labels, new_labels: novas,
        apoio_ids: apoios.filter((a) => a !== quem), requested_by: pediu || null, checklist: modeloPassos.join("\n"), recorrencia: rec || null,
        process_id: proc?.id ?? null, client_id: cli?.id ?? null, vincular_publicacao: comPub,
      });
      if (!r.ok) {
        setErr({ text: r.error, field: r.field });
        if (r.field) form.current?.querySelector<HTMLElement>(`[data-campo="${r.field}"]`)?.focus();
        return;
      }
      onClose();
      if (abrir) router.push(`/app/board?tab=tarefas&card=t.${r.id}`);
      else mostrarToast({ texto: `Tarefa criada no Board${quem && quem !== eu ? ` para ${nomeMembro(quem)}` : ""}.` });
    });
  };

  const chip = "badge border-line bg-sunken text-ink";
  const campoErr = (f: string) => (err?.field === f ? { "aria-invalid": true as const, "aria-describedby": `${uid}-err` } : {});

  return (
    <Modal titulo="Nova tarefa" sub="Toda tarefa tem um responsável e uma data. O resto é opcional." onClose={onClose} largura="max-w-lg">
      <form ref={form} className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        const sub = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        enviar(sub?.value === "abrir");
      }}>
        <div>
          <label className="label" htmlFor={`${uid}-titulo`}>O que precisa ser feito</label>
          <input id={`${uid}-titulo`} data-autofocus data-campo="title" className="input" value={titulo} maxLength={200} required minLength={2}
            placeholder="Ex.: Pedir ao cliente o comprovante de pagamento" onChange={(e) => setTitulo(e.target.value)} {...campoErr("title")} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor={`${uid}-quem`}>Responsável</label>
            <select id={`${uid}-quem`} data-campo="assigned_to" className="input" value={quem} onChange={(e) => setQuem(e.target.value)} {...campoErr("assigned_to")}>
              {opcoesMembro()}
            </select>
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-tipo`}>Tipo</label>
            <select id={`${uid}-tipo`} data-campo="tipo" className="input" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Outra (sem tipo)</option>
              {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-data`}>Vence <span className="font-normal text-muted">(opcional)</span></label>
          <div className="flex flex-wrap gap-1.5">
            <input id={`${uid}-data`} data-campo="due_date" type="date" className="input w-auto flex-1" value={data} onChange={(e) => setData(e.target.value)} {...campoErr("due_date")} />
            <button type="button" className={`btn-ghost px-3 ${data === hoje ? "border-ink" : ""}`} aria-pressed={data === hoje} onClick={() => setData(hoje)}>Hoje</button>
            <button type="button" className={`btn-ghost px-3 ${data === amanha ? "border-ink" : ""}`} aria-pressed={data === amanha} onClick={() => setData(amanha)}>Amanhã</button>
          </div>
        </div>

        <fieldset>
          <legend className="label">Ligada a</legend>
          <div className="flex flex-wrap items-center gap-1.5">
            {pubId && comPub && (
              <span className={chip}><FileText size={12} aria-hidden />Publicação: {pubRotulo || "esta publicação"}
                <button type="button" className="text-muted hover:text-ink" aria-label="Tirar a ligação com a publicação" onClick={() => setComPub(false)}><X size={12} aria-hidden /></button>
              </span>
            )}
            {pubId && !comPub && <button type="button" className="btn-link text-small" onClick={() => setComPub(true)}><Plus size={12} aria-hidden className="mr-0.5 inline" />Publicação</button>}
            {proc ? (
              <span className={chip}><Folder size={12} aria-hidden />Processo: {proc.nome}
                <button type="button" className="text-muted hover:text-ink" aria-label="Tirar a ligação com o processo" onClick={() => setProc(null)}><X size={12} aria-hidden /></button>
              </span>
            ) : <button type="button" className="btn-link text-small" aria-expanded={escolhendo === "processo"} onClick={() => setEscolhendo(escolhendo === "processo" ? null : "processo")}><Plus size={12} aria-hidden className="mr-0.5 inline" />Processo</button>}
            {cli ? (
              <span className={chip}><User size={12} aria-hidden />Cliente: {cli.nome}
                <button type="button" className="text-muted hover:text-ink" aria-label="Tirar a ligação com o cliente" onClick={() => setCli(null)}><X size={12} aria-hidden /></button>
              </span>
            ) : <button type="button" className="btn-link text-small" aria-expanded={escolhendo === "cliente"} onClick={() => setEscolhendo(escolhendo === "cliente" ? null : "cliente")}><Plus size={12} aria-hidden className="mr-0.5 inline" />Cliente</button>}
          </div>
          {escolhendo && (
            <div className="mt-2">
              <label className="sr-only" htmlFor={`${uid}-esc`}>{escolhendo === "processo" ? "Escolha o processo" : "Escolha o cliente"}</label>
              <select id={`${uid}-esc`} data-campo={escolhendo === "processo" ? "process_id" : "client_id"} className="input" defaultValue="" autoFocus disabled={!opcoes}
                onChange={(e) => {
                  const lista = escolhendo === "processo" ? opcoes?.processos : opcoes?.clientes;
                  const o = lista?.find((x) => x.id === e.target.value);
                  if (!o) return;
                  if (escolhendo === "processo") setProc(o); else setCli(o);
                  setEscolhendo(null);
                }}>
                <option value="">{!opcoes ? "Carregando…" : escolhendo === "processo" ? "Escolha o processo" : "Escolha o cliente"}</option>
                {(escolhendo === "processo" ? opcoes?.processos : opcoes?.clientes)?.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
              </select>
              {opcoes && (escolhendo === "processo" ? !opcoes.processos.length : !opcoes.clientes.length) && (
                <p className="hint">{escolhendo === "processo" ? "Nenhum processo cadastrado." : "Nenhum cliente disponível para a sua função."}</p>
              )}
            </div>
          )}
        </fieldset>

        <details className="rounded-xl border border-line" open={err?.field ? ["description", "labels", "apoio_id", "apoio_ids", "requested_by", "recorrencia", "priority"].includes(err.field) || undefined : undefined}>
          <summary className="cursor-pointer px-4 py-2.5 text-ui text-ink">Mais opções</summary>
          <div className="grid gap-3 border-t border-line p-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${uid}-det`}>Detalhes <span className="font-normal text-muted">(opcional)</span></label>
              <textarea id={`${uid}-det`} data-campo="description" rows={3} maxLength={MAX_DETALHES} className="input" value={detalhes}
                onChange={(e) => setDetalhes(e.target.value)} aria-describedby={`${uid}-det-n`} />
              <p id={`${uid}-det-n`} className="hint tabular-nums">{detalhes.length.toLocaleString("pt-BR")} de 4.000</p>
            </div>
            <div className="sm:col-span-2">
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" role="switch" data-campo="priority" className="mt-0.5 size-4 accent-[var(--color-brand)]" checked={alta} onChange={(e) => setAlta(e.target.checked)} aria-describedby={`${uid}-alta`} />
                <span>
                  <span className="text-ui text-ink">Prioridade alta</span>
                  <span id={`${uid}-alta`} className="block text-caption text-muted">A urgência dos prazos já aparece sozinha. Use só para o que não pode esperar.</span>
                </span>
              </label>
            </div>
            <fieldset className="sm:col-span-2">
              <legend className="label">Etiquetas <span className="font-normal text-muted">({totalEtiquetas} de {MAX_LABELS_POR_TAREFA})</span></legend>
              <div className="flex flex-wrap gap-1.5">
                {(opcoes?.etiquetas ?? []).map((l) => {
                  const on = labels.includes(l.id);
                  return (
                    <label key={l.id} className={`badge cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${on ? `${LABEL_CLASS[isLabelColor(l.cor) ? l.cor : "slate"]} ring-2 ring-ink/30` : "border-line bg-sheet text-ink-2"}`}>
                      <input type="checkbox" className="sr-only" data-campo="labels" checked={on} disabled={!on && totalEtiquetas >= MAX_LABELS_POR_TAREFA}
                        onChange={(e) => setLabels(e.target.checked ? [...labels, l.id] : labels.filter((x) => x !== l.id))} />
                      {on ? "✓ " : ""}{l.nome}
                    </label>
                  );
                })}
                {novas.map((n) => (
                  <span key={n} className="badge border-ink/30 bg-sunken text-ink">{n} <span className="text-muted">(nova)</span>
                    <button type="button" aria-label={`Remover etiqueta ${n}`} className="text-muted hover:text-ink" onClick={() => setNovas(novas.filter((x) => x !== n))}><X size={12} aria-hidden /></button>
                  </span>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <label className="sr-only" htmlFor={`${uid}-nova`}>Adicionar etiqueta</label>
                <input id={`${uid}-nova`} className="input py-2" maxLength={30} placeholder="Adicionar etiqueta" value={novaTxt}
                  onChange={(e) => setNovaTxt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addNova(); } }} />
                <button type="button" className="btn-ghost" onClick={addNova} disabled={!novaTxt.trim() || totalEtiquetas >= MAX_LABELS_POR_TAREFA}>Adicionar</button>
              </div>
            </fieldset>
            <fieldset className="sm:col-span-2">
              <legend className="label">Apoio <span className="font-normal text-muted">(até {MAX_APOIOS}, opcional)</span></legend>
              <div className="flex max-h-32 flex-wrap gap-x-4 gap-y-1.5 overflow-y-auto">
                {membros.filter((m) => m.id !== quem).map((m) => {
                  const on = apoios.includes(m.id);
                  return (
                    <label key={m.id} className={`flex items-center gap-2 text-small ${!on && apoios.length >= MAX_APOIOS ? "text-muted" : "text-ink"}`}>
                      <input type="checkbox" data-campo="apoio_ids" className="size-4" checked={on} disabled={!on && apoios.length >= MAX_APOIOS}
                        onChange={(e) => setApoios(e.target.checked ? [...apoios, m.id] : apoios.filter((x) => x !== m.id))} {...campoErr("apoio_ids")} />
                      {m.id === eu ? `${m.nome} (você)` : m.nome}
                    </label>
                  );
                })}
                {!membros.some((m) => m.id !== quem) && <p className="hint">Ninguém mais na equipe.</p>}
              </div>
            </fieldset>
            <div>
              <label className="label" htmlFor={`${uid}-pediu`}>Quem pediu</label>
              <select id={`${uid}-pediu`} data-campo="requested_by" className="input" value={pediu} onChange={(e) => setPediu(e.target.value)} aria-describedby={`${uid}-pediu-h`}>
                {opcoesMembro()}
              </select>
              <p id={`${uid}-pediu-h`} className="hint">Troque quando criar a tarefa a pedido de outra pessoa.</p>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-modelo`}>Modelo de checklist</label>
              <select id={`${uid}-modelo`} className="input" value={modelo} onChange={(e) => setModelo(e.target.value)} disabled={!opcoes?.modelos.length}>
                <option value="">Sem checklist</option>
                {(opcoes?.modelos ?? []).map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-rec`}>Repetir</label>
              <select id={`${uid}-rec`} data-campo="recorrencia" className="input" value={rec} onChange={(e) => setRec(e.target.value)} disabled={!data} aria-describedby={`${uid}-rec-h`}>
                <option value="">Não</option>
                {RECORRENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <p id={`${uid}-rec-h`} className="hint">{data ? "Ao concluir, a próxima é criada sozinha." : "Informe o vencimento para repetir."}</p>
            </div>
          </div>
        </details>

        {err && <p id={`${uid}-err`} role="alert" className="text-small text-danger">{err.text}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="submit" value="abrir" className="btn-ghost" disabled={pending}>Criar e abrir</button>
          <button type="submit" value="criar" className="btn-primary" disabled={pending}>{pending ? "Criando…" : "Criar tarefa"}</button>
        </div>
      </form>
    </Modal>
  );
}
