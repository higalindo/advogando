"use client";
import { confirmarDescarte } from "@/components/app/descartar";
import { useCallback, useEffect, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/nav-painel";
import { ChevronDown, ChevronRight, Plus, Sparkles, X } from "lucide-react";
import { createTaskV2 } from "../../_actions/board";
import {
  TIPOS_TAREFA, TIPO_PADRAO, RECORRENCIAS, MAX_LABELS_POR_TAREFA, MAX_APOIOS, sugerirModelo, semAcento, type Template,
} from "./board-config";
import { ComboBox, DateField, LabelPicker, MemberMulti, type ComboOpcao } from "./pickers";
import type { LabelChip } from "./task-card";

/** Opção dos seletores do Board. `sub`: segunda linha (ex.: cliente do processo); `clienteId`: cliente ligado ao processo. */
export type Opcao = { id: string; nome: string; sub?: string | null; busca?: string; clienteId?: string | null };

const FOCAVEIS = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** Campo do servidor (r.field) → id do controle no formulário. */
const CAMPO_ID: Record<string, string> = {
  title: "nt-title", assigned_to: "nt-resp", tipo: "nt-tipo", due_date: "nt-due", process_id: "nt-proc", client_id: "nt-cli",
  description: "nt-desc", priority: "nt-prio", apoio_ids: "nt-apoio", apoio_id: "nt-apoio", requested_by: "nt-pediu",
  labels: "nt-etq", recorrencia: "nt-rec",
};
const MAIS_OPCOES = new Set(["description", "priority", "apoio_ids", "apoio_id", "requested_by", "labels", "recorrencia"]);

/**
 * "Nova tarefa" em janela (modal): o essencial à vista (o quê, responsável, tipo, vencimento, ligada a processo/cliente)
 * e "Mais opções" com detalhes, prioridade, etiquetas, apoio (até 5), quem pediu, checklist e repetição.
 * Esc fecha primeiro a lista ou o calendário aberto; depois a janela (pergunta antes de descartar o que foi digitado).
 * O rascunho não fica guardado. Abre pelo botão ou por ?novo=1 na URL.
 */
export function NewTaskForm({ open: abertoInicial, userId, hoje, amanha, membros, processos, clientes, etiquetas, modelos, abrirBase, botaoClassName = "btn-primary" }: {
  open: boolean; userId: string; hoje: string; amanha: string; membros: Opcao[]; processos: Opcao[]; clientes: Opcao[];
  etiquetas: LabelChip[]; modelos: Template[]; abrirBase: string; botaoClassName?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [aberto, setAberto] = useState(abertoInicial);
  const botao = useRef<HTMLButtonElement>(null);
  // o portal só existe no navegador (com ?novo=1 a janela abre logo depois da hidratação)
  const [montado, setMontado] = useState(false);
  useEffect(() => { setMontado(true); }, []);

  // ?novo=1 chegando por navegação no cliente (menu, atalho, "Nova tarefa" do estado vazio): o componente já está montado
  useEffect(() => { if (abertoInicial) setAberto(true); }, [abertoInicial]);
  /** Tira o ?novo=1 da URL, para que um novo pedido de "Nova tarefa" volte a abrir a janela. */
  const semNovo = useCallback(() => {
    if (!searchParams.has("novo")) return;
    const p = new URLSearchParams(searchParams.toString());
    p.delete("novo");
    router.replace(`/app/board?${p.toString()}`, { scroll: false });
  }, [router, searchParams]);

  return (
    <>
      <button ref={botao} type="button" className={botaoClassName} onClick={() => setAberto(true)} aria-haspopup="dialog" aria-expanded={aberto}>
        <Plus size={16} aria-hidden /> Nova tarefa
      </button>
      {aberto && montado && createPortal(
        <Janela {...{ userId, hoje, amanha, membros, processos, clientes, etiquetas, modelos, abrirBase }}
          onClose={(depois) => { setAberto(false); semNovo(); if (depois) router.push(depois, { scroll: false }); else botao.current?.focus(); }} />,
        document.body,
      )}
    </>
  );
}

function Janela({ userId, hoje, amanha, membros, processos, clientes, etiquetas, modelos, abrirBase, onClose }: {
  userId: string; hoje: string; amanha: string; membros: Opcao[]; processos: Opcao[]; clientes: Opcao[];
  etiquetas: LabelChip[]; modelos: Template[]; abrirBase: string; onClose: (abrirHref?: string) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [dirty, setDirty] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [resp, setResp] = useState<string>(userId);
  const [tipo, setTipo] = useState(TIPO_PADRAO);
  const [due, setDue] = useState("");
  const [procId, setProcId] = useState<string | null>(null);
  const [cliId, setCliId] = useState<string | null>(null);
  const [buscaProc, setBuscaProc] = useState(false);
  const [buscaCli, setBuscaCli] = useState(false);
  const [mais, setMais] = useState(false);
  const [detalhes, setDetalhes] = useState("");
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [novas, setNovas] = useState<string[]>([]);
  const [apoios, setApoios] = useState<string[]>([]);
  const [pediu, setPediu] = useState<string | null>(userId);
  const [checklist, setChecklist] = useState("");
  const [modeloId, setModeloId] = useState("");
  const [rec, setRec] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [invalido, setInvalido] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const sujo = () => setDirty(true);

  const opMembros: ComboOpcao[] = membros.map((m) => ({ id: m.id, label: m.id === userId ? `${m.nome} (você)` : m.nome }));
  const opProcessos: ComboOpcao[] = processos.map((p) => ({ id: p.id, label: p.nome, sub: p.sub, busca: p.busca }));
  const opClientes: ComboOpcao[] = clientes.map((c) => ({ id: c.id, label: c.nome, sub: c.sub, busca: c.busca }));
  const totalEtiquetas = marcadas.length + novas.length;
  const sugestao = !modeloId && !checklist.trim() ? sugerirModelo(titulo, modelos) : null;

  // foco inicial, rolagem da página travada, Tab preso na janela
  useEffect(() => {
    document.getElementById("nt-title")?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, []);

  const fechar = () => {
    if (!dirty) { onClose(); return; }
    void confirmarDescarte().then((sim) => { if (sim) onClose(); });
  };
  const limpar = () => {
    formRef.current?.reset();
    setTitulo(""); setResp(userId); setTipo(TIPO_PADRAO); setDue(""); setProcId(null); setCliId(null); setBuscaProc(false); setBuscaCli(false);
    setDetalhes(""); setMarcadas([]); setNovas([]); setApoios([]); setPediu(userId); setChecklist(""); setModeloId(""); setRec("");
    setInvalido(null); setDirty(false);
  };
  const usarModelo = (id: string) => {
    setModeloId(id);
    const m = modelos.find((x) => x.id === id);
    setChecklist(m ? m.steps.join("\n") : "");
    sujo();
  };
  const criarEtiqueta = (nome: string) => {
    const n = nome.trim().slice(0, 30);
    if (!n || totalEtiquetas >= MAX_LABELS_POR_TAREFA) return;
    const existente = etiquetas.find((e) => semAcento(e.name) === semAcento(n));
    if (existente) { if (!marcadas.includes(existente.id)) setMarcadas([...marcadas, existente.id]); }
    else if (!novas.some((x) => semAcento(x) === semAcento(n))) setNovas([...novas, n]);
    sujo();
  };
  const escolherProcesso = (id: string | null) => {
    setProcId(id); setBuscaProc(false); sujo();
    const p = processos.find((x) => x.id === id);
    if (p?.clienteId && !cliId) setCliId(p.clienteId);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fechar(); return; }
    if (e.key !== "Tab" || !formRef.current) return;
    const itens = Array.from(formRef.current.querySelectorAll<HTMLElement>(FOCAVEIS)).filter((x) => x.offsetParent !== null);
    if (!itens.length) return;
    const first = itens[0], last = itens[itens.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const erroClasse = (campo: string) => (invalido === campo ? "border-danger ring-1 ring-danger" : "");
  const nomeProc = processos.find((p) => p.id === procId);
  const nomeCli = clientes.find((c) => c.id === cliId);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-scrim p-3 sm:items-center sm:p-6"
      onMouseDown={(e) => { if (e.target === e.currentTarget) fechar(); }}>
      <form ref={formRef} id="nova-tarefa" role="dialog" aria-modal="true" aria-labelledby="nova-tarefa-titulo" aria-describedby="nova-tarefa-sub"
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col rounded-[16px] border border-line bg-sheet shadow-overlay sm:max-h-[calc(100dvh-3rem)]"
        data-dirty={dirty ? "true" : undefined}
        onChange={sujo} onKeyDown={onKeyDown}
        onSubmit={(e) => {
          e.preventDefault();
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const abrir = submitter?.value === "abrir";
          const fd = new FormData(e.currentTarget);
          setMsg(null); setInvalido(null);
          start(async () => {
            const r = await createTaskV2(fd);
            if (!r.ok) {
              setMsg({ ok: false, text: r.error });
              if (r.field) {
                setInvalido(r.field);
                if (MAIS_OPCOES.has(r.field)) setMais(true);
                setTimeout(() => document.getElementById(CAMPO_ID[r.field!] ?? "")?.focus(), 0);
              }
              return;
            }
            limpar();
            if (abrir) onClose(`${abrirBase}${r.id}`);
            else { setMsg({ ok: true, text: "Tarefa criada. Dá para lançar outra." }); document.getElementById("nt-title")?.focus(); }
          });
        }}>
        <div className="flex items-start gap-3 border-b border-line px-6 py-5">
          <div className="min-w-0 flex-1">
            <h2 id="nova-tarefa-titulo" className="text-title-2 text-ink">Nova tarefa</h2>
            <p id="nova-tarefa-sub" className="mt-0.5 text-small text-muted">Toda tarefa tem alguém responsável e, se quiser, uma data. O resto é opcional.</p>
          </div>
          <button type="button" className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar" onClick={fechar}><X size={16} aria-hidden /></button>
        </div>

        <div className="relative min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="nt-title" className="label">O que precisa ser feito</label>
              <input id="nt-title" name="title" required minLength={2} maxLength={200} className={`input ${erroClasse("title")}`} value={titulo}
                aria-invalid={invalido === "title" || undefined}
                onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Pedir ao cliente o comprovante de residência" />
            </div>

            <div>
              <input type="hidden" name="assigned_to" value={resp} />
              <ComboBox id="nt-resp" label="Responsável" opcoes={opMembros} value={resp} placeholder="Quem vai fazer"
                emptyText="Ninguém da equipe com esse nome." invalid={invalido === "assigned_to"}
                onChange={(v) => { if (v) { setResp(v); setApoios((a) => a.filter((x) => x !== v)); sujo(); } }} />
            </div>
            <div>
              <label htmlFor="nt-tipo" className="label">Tipo</label>
              <select id="nt-tipo" name="tipo" className={`input ${erroClasse("tipo")}`} value={tipo} onChange={(e) => setTipo(e.target.value)}>
                <option value="">Sem tipo</option>
                {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>

            <div className="sm:col-span-2 sm:max-w-sm">
              <DateField id="nt-due" name="due_date" label={<>Vence <span className="font-normal text-muted">(opcional)</span></>}
                value={due} hoje={hoje} amanha={amanha} onChange={(v) => { setDue(v); if (!v) setRec(""); sujo(); }} />
            </div>

            <fieldset className="sm:col-span-2">
              <legend className="label">Ligada a <span className="font-normal text-muted">(opcional)</span></legend>
              <input type="hidden" name="process_id" value={procId ?? ""} />
              <input type="hidden" name="client_id" value={cliId ?? ""} />
              <div className="flex flex-wrap items-start gap-2">
                {nomeProc ? (
                  <span className="badge inline-flex max-w-full items-center gap-1 border-line bg-sunken py-1 text-ink">
                    <span className="text-muted">Processo:</span> <span className="truncate">{nomeProc.nome}</span>
                    <button type="button" className="text-muted hover:text-ink" aria-label="Tirar o processo" onClick={() => { setProcId(null); sujo(); }}><X size={12} aria-hidden /></button>
                  </span>
                ) : !buscaProc && (
                  <button type="button" className="btn-ghost rounded-full px-3 py-1 text-small" onClick={() => setBuscaProc(true)}><Plus size={14} aria-hidden /> Processo</button>
                )}
                {nomeCli ? (
                  <span className="badge inline-flex max-w-full items-center gap-1 border-line bg-sunken py-1 text-ink">
                    <span className="text-muted">Cliente:</span> <span className="truncate">{nomeCli.nome}</span>
                    <button type="button" className="text-muted hover:text-ink" aria-label="Tirar o cliente" onClick={() => { setCliId(null); sujo(); }}><X size={12} aria-hidden /></button>
                  </span>
                ) : !buscaCli && (
                  <button type="button" className="btn-ghost rounded-full px-3 py-1 text-small" onClick={() => setBuscaCli(true)}><Plus size={14} aria-hidden /> Cliente</button>
                )}
              </div>
              {buscaProc && !procId && (
                <div className="mt-2">
                  <ComboBox id="nt-proc" label="Escolha o processo" opcoes={opProcessos} value={null} autoFocus invalid={invalido === "process_id"}
                    placeholder="Busque pelas partes, cliente ou número" emptyText="Nenhum processo encontrado."
                    onChange={escolherProcesso} onEscapeVazio={() => setBuscaProc(false)}
                    extra={<button type="button" className="btn-link text-small" onClick={() => setBuscaProc(false)}>Voltar</button>} />
                </div>
              )}
              {buscaCli && !cliId && (
                <div className="mt-2">
                  <ComboBox id="nt-cli" label="Escolha o cliente" opcoes={opClientes} value={null} autoFocus invalid={invalido === "client_id"}
                    placeholder="Busque pelo nome do cliente" emptyText="Nenhum cliente encontrado."
                    onChange={(v) => { setCliId(v); setBuscaCli(false); sujo(); }} onEscapeVazio={() => setBuscaCli(false)}
                    extra={<button type="button" className="btn-link text-small" onClick={() => setBuscaCli(false)}>Voltar</button>} />
                </div>
              )}
            </fieldset>
          </div>

          <div className="mt-5 rounded-xl border border-line">
            <button type="button" className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left text-sm font-semibold" aria-expanded={mais} aria-controls="nt-mais"
              onClick={() => setMais((m) => !m)}>
              {mais ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />} Mais opções
            </button>
            <div id="nt-mais" hidden={!mais} className="grid gap-4 border-t border-line p-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="nt-desc" className="label">Detalhes <span className="font-normal text-muted">(opcional)</span></label>
                <textarea id="nt-desc" name="description" rows={3} maxLength={4000} className={`input ${erroClasse("description")}`} value={detalhes}
                  onChange={(e) => setDetalhes(e.target.value)} aria-describedby="nt-desc-cont" />
                <p id="nt-desc-cont" className="hint">{detalhes.length.toLocaleString("pt-BR")} de 4.000 caracteres.</p>
              </div>
              <div>
                <label htmlFor="nt-prio" className="label">Prioridade</label>
                <select id="nt-prio" name="priority" className="input" defaultValue="normal" aria-describedby="nt-prio-hint">
                  <option value="baixa">Baixa</option><option value="normal">Normal</option><option value="alta">Alta</option>
                </select>
                <p id="nt-prio-hint" className="hint">Prazo já tem urgência própria. Use “Alta” só para o que não pode esperar.</p>
              </div>
              <div>
                <label htmlFor="nt-rec" className="label">Repetir <span className="font-normal text-muted">(opcional)</span></label>
                <select id="nt-rec" name="recorrencia" className={`input ${erroClasse("recorrencia")}`} value={rec} onChange={(e) => setRec(e.target.value)} disabled={!due} aria-describedby="nt-rec-hint">
                  <option value="">Não</option>
                  {RECORRENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <p id="nt-rec-hint" className="hint">{due ? "Ao concluir, a próxima é criada sozinha." : "Informe o vencimento para repetir."}</p>
              </div>

              <div className="sm:col-span-2">
                <p className="label" id="nt-etq-rot">Etiquetas <span className="font-normal text-muted">({totalEtiquetas} de {MAX_LABELS_POR_TAREFA})</span></p>
                {marcadas.map((id) => <input key={id} type="hidden" name="labels" value={id} />)}
                {novas.map((n) => <input key={n} type="hidden" name="new_label" value={n} />)}
                <div id="nt-etq" tabIndex={-1} aria-labelledby="nt-etq-rot" className={invalido === "labels" ? "rounded-lg ring-1 ring-danger" : ""}>
                  <LabelPicker id="nt-etq-pick" etiquetas={etiquetas} selecionadas={marcadas} novas={novas} max={MAX_LABELS_POR_TAREFA}
                    onToggle={(id) => { setMarcadas((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id])); sujo(); }}
                    onCriar={criarEtiqueta} onTirarNova={(n) => { setNovas((v) => v.filter((x) => x !== n)); sujo(); }} />
                </div>
              </div>

              <div>
                <MemberMulti id="nt-apoio" name="apoio_ids" label={<>Apoio <span className="font-normal text-muted">(até {MAX_APOIOS}, opcional)</span></>}
                  membros={membros} value={apoios} max={MAX_APOIOS} excluir={[resp]}
                  onChange={(v) => { setApoios(v); sujo(); }} />
              </div>
              <div>
                <input type="hidden" name="requested_by" value={pediu ?? ""} />
                <ComboBox id="nt-pediu" label={<>Quem pediu <span className="font-normal text-muted">(opcional)</span></>} opcoes={opMembros} value={pediu}
                  clearable placeholder="Não informado" emptyText="Ninguém da equipe com esse nome." invalid={invalido === "requested_by"}
                  hint="Troque quando lançar a tarefa a pedido de outra pessoa."
                  onChange={(v) => { setPediu(v); sujo(); }} />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor={modelos.length > 0 ? "nt-modelo" : "nt-checklist"} className="label">Checklist <span className="font-normal text-muted">(opcional)</span></label>
                {modelos.length > 0 && (
                  <select id="nt-modelo" className="input mb-2" value={modeloId} onChange={(e) => usarModelo(e.target.value)} aria-label="Modelo de checklist">
                    <option value="">Sem modelo de checklist</option>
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
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-line px-6 py-4">
          {msg && <span role={msg.ok ? "status" : "alert"} className={`mr-auto text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</span>}
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="btn-ghost" onClick={fechar}>Cancelar</button>
            <button type="submit" name="intent" value="abrir" className="btn-ghost" disabled={pending}>Criar e abrir</button>
            <button type="submit" name="intent" value="criar" className="btn-primary" disabled={pending}>{pending ? "Salvando…" : "Criar tarefa"}</button>
          </div>
        </div>
      </form>
    </div>
  );
}
