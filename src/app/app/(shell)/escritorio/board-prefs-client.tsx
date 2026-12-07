"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Lock, Plus } from "lucide-react";
import {
  ETAPAS_PRAZO, TASK_COLS, ETAPAS_PROCESSO, LABEL_COLORS, LABEL_COLOR_NAME, LABEL_CLASS, MAX_CHECKLIST,
  normalizeConfig, ocultaveisPrazo, labelEtapaPrazo, labelTaskCol, labelEtapaProcesso,
  type BoardConfig, type EtapaPrazo, type TaskCol, type EtapaProcesso, type LabelColor, type Label, type Template,
} from "../board/board-config";
import { saveBoardConfig, createLabel, updateLabel, archiveLabel, saveChecklistTemplate, archiveChecklistTemplate } from "../../_actions/board";
import { abrirModal, Modal } from "./equipe-client";
import { Switch } from "./acessos-ui";

type Msg = { ok: boolean; text: string } | null;
const Aviso = ({ msg }: { msg: Msg }) => (msg ? <p role={msg.ok ? "status" : "alert"} className={`text-small ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p> : null);
/** Interruptor com o texto visível ao lado. */
function Linha(p: { checked: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean; describedBy?: string }) {
  return <span className="flex items-center gap-3"><Switch {...p} /><span className="text-ink">{p.label}</span></span>;
}
const toggle = <K extends string>(arr: K[], k: K, on: boolean) => (on ? arr.filter((x) => x !== k) : [...new Set([...arr, k])]);

/* ---------------- Colunas do Board ---------------- */

/** Colunas e regras do Board dentro de Preferências (sócios). Mantém os nomes das colunas já salvos. */
export function BoardColunas({ inicial }: { inicial: BoardConfig }) {
  const router = useRouter();
  const [cfg, setCfg] = useState<BoardConfig>(inicial);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const ocultaveis = ocultaveisPrazo(cfg.exigirConferencia);
  const set = (c: BoardConfig) => { setCfg(normalizeConfig(c)); setMsg(null); };

  const salvar = () => start(async () => {
    const r = await saveBoardConfig(cfg);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setMsg({ ok: true, text: "Colunas do Board salvas." });
    router.refresh();
  });

  return (
    <div className="mt-3 space-y-4 text-sm">
      <fieldset>
        <legend className="font-semibold text-ink">Prazos</legend>
        <ul className="mt-2 space-y-1.5">
          {ETAPAS_PRAZO.map((e) => {
            const pode = ocultaveis.includes(e.key);
            const on = !cfg.prazos.ocultas.includes(e.key);
            return (
              <li key={e.key} className="flex min-h-9 items-center gap-3">
                {pode
                  ? <Linha checked={on} label={labelEtapaPrazo(cfg, e.key)} onChange={(v) => set({ ...cfg, prazos: { ...cfg.prazos, ocultas: toggle<EtapaPrazo>(cfg.prazos.ocultas, e.key, v) } })} disabled={pending} />
                  : <span className="flex items-center gap-2 text-ink-2"><Lock size={13} className="text-muted" aria-hidden />{labelEtapaPrazo(cfg, e.key)}<span className="text-small text-muted">· sempre aparece</span></span>}
              </li>
            );
          })}
        </ul>
        <div className="mt-3">
          <Linha checked={cfg.exigirConferencia} label="Protocolar só depois de Conferir" describedBy="bp-conf-h" disabled={pending}
            onChange={(v) => set({ ...cfg, exigirConferencia: v, prazos: { ...cfg.prazos, ocultas: v ? cfg.prazos.ocultas.filter((k) => k !== "conferir") : cfg.prazos.ocultas } })} />
          <p id="bp-conf-h" className="hint">Com a regra ligada, a coluna Conferência não pode ser escondida e outra pessoa confere antes do protocolo.</p>
        </div>
        <label className="mt-3 block">
          <span className="label">Dias no quadro depois de cumprido</span>
          <input type="number" min={1} max={30} className="input w-28" value={cfg.diasNoQuadro} disabled={pending}
            onChange={(e) => set({ ...cfg, diasNoQuadro: Math.max(1, Math.min(30, Math.trunc(Number(e.target.value) || 1))) })} aria-describedby="bp-dias-h" />
          <span id="bp-dias-h" className="hint">De 1 a 30 dias.</span>
        </label>
      </fieldset>

      <fieldset>
        <legend className="font-semibold text-ink">Tarefas</legend>
        <ul className="mt-2 space-y-1.5">
          {TASK_COLS.map((c) => (
            <li key={c.key} className="flex min-h-9 items-center gap-3">
              {c.opcional
                ? <Linha checked={!cfg.tarefas.ocultas.includes(c.key)} label={labelTaskCol(cfg, c.key)} disabled={pending}
                    onChange={(v) => set({ ...cfg, tarefas: { ...cfg.tarefas, ocultas: toggle<TaskCol>(cfg.tarefas.ocultas, c.key, v) } })} />
                : <span className="flex items-center gap-2 text-ink-2"><Lock size={13} className="text-muted" aria-hidden />{labelTaskCol(cfg, c.key)}</span>}
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset>
        <legend className="font-semibold text-ink">Processos</legend>
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {ETAPAS_PROCESSO.map((c) => (
            <li key={c.key}>
              <label className="flex min-h-9 items-center gap-2">
                <input type="checkbox" className="size-4" checked={!cfg.processos.ocultas.includes(c.key)} disabled={!c.opcional || pending}
                  onChange={(e) => set({ ...cfg, processos: { ...cfg.processos, ocultas: toggle<EtapaProcesso>(cfg.processos.ocultas, c.key, e.target.checked) } })} />
                <span className={c.opcional ? "text-ink" : "text-ink-2"}>{labelEtapaProcesso(cfg, c.key)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" onClick={salvar} disabled={pending}>{pending ? "Salvando…" : "Salvar colunas do Board"}</button>
        <Aviso msg={msg} />
      </div>
      <p className="text-small text-muted">Nomes das colunas, limite em andamento e a exceção para sócios ficam na configuração completa, no próprio Board.</p>
    </div>
  );
}

/* ---------------- Modelos de checklist ---------------- */

export function ModelosChecklist({ modelos }: { modelos: Template[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [edit, setEdit] = useState<Template | null>(null);
  const [k, setK] = useState(0);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);
  const abrir = (t: Template | null) => { setEdit(t); setK((x) => x + 1); requestAnimationFrame(() => abrirModal(ref.current)); };
  const ativos = modelos.filter((m) => !m.archived);
  const aposentados = modelos.filter((m) => m.archived);
  const aposentar = (id: string, v: boolean) => start(async () => {
    const r = await archiveChecklistTemplate(id, v);
    setMsg(r.ok ? null : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  });
  return (
    <div className="mt-3 text-sm">
      {ativos.length ? (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {ativos.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{m.name}</p>
                <p className="text-small text-muted">{m.steps.length} {m.steps.length === 1 ? "passo" : "passos"}{m.keywords.length ? ` · sugere quando o título tem: ${m.keywords.join(", ")}` : ""}</p>
              </div>
              <button type="button" className="btn-link text-small" onClick={() => abrir(m)}>Editar</button>
              <button type="button" className="btn-link text-small" disabled={pending} onClick={() => aposentar(m.id, true)}>Aposentar</button>
            </li>
          ))}
        </ul>
      ) : <p className="text-muted">Nenhum modelo ainda.</p>}
      {aposentados.length > 0 && (
        <details className="mt-2"><summary className="cursor-pointer text-small text-muted">Aposentados ({aposentados.length})</summary>
          <ul className="mt-1 space-y-1">{aposentados.map((m) => <li key={m.id} className="flex items-center gap-2 text-small"><span className="flex-1 text-muted">{m.name}</span><button type="button" className="btn-link text-small" disabled={pending} onClick={() => aposentar(m.id, false)}>Reativar</button></li>)}</ul>
        </details>
      )}
      <button type="button" className="btn-ghost mt-3" onClick={() => abrir(null)}><Plus size={15} aria-hidden /> Novo modelo</button>
      <Aviso msg={msg} />
      <Modal dref={ref} title={edit ? "Editar modelo de checklist" : "Novo modelo de checklist"}>
        <ModeloForm key={k} modelo={edit} onDone={() => { ref.current?.close(); router.refresh(); }} onCancel={() => ref.current?.close()} />
      </Modal>
    </div>
  );
}

function ModeloForm({ modelo, onDone, onCancel }: { modelo: Template | null; onDone: () => void; onCancel: () => void }) {
  const [nome, setNome] = useState(modelo?.name ?? "");
  const [passos, setPassos] = useState((modelo?.steps ?? []).join("\n"));
  const [palavras, setPalavras] = useState((modelo?.keywords ?? []).join(", "));
  const [erro, setErro] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();
  const lista = passos.split("\n").map((s) => s.trim()).filter(Boolean);
  const chaves = palavras.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const excesso = lista.length > MAX_CHECKLIST;
  const muitasChaves = chaves.length > 5;
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault(); if (excesso || muitasChaves) return; setErro(null);
      start(async () => {
        const r = await saveChecklistTemplate({ id: modelo?.id ?? null, name: nome, steps: lista, keywords: chaves });
        if (!r.ok) { setErro({ text: r.error, field: r.field }); return; }
        onDone();
      });
    }}>
      <label className="block">
        <span className="label">Nome *</span>
        <input className="input" required minLength={2} maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} aria-invalid={erro?.field === "name"} placeholder="Ex.: Contestação" />
      </label>
      <label className="block">
        <span className="label">Passos * <span className="font-normal text-muted">(um por linha)</span></span>
        <textarea className="input min-h-36" required value={passos} onChange={(e) => setPassos(e.target.value)} aria-invalid={excesso || erro?.field === "steps"} aria-describedby="mc-passos-h" />
        <span id="mc-passos-h" className={`hint ${excesso ? "!text-danger" : ""}`}>{lista.length} de {MAX_CHECKLIST} passos.</span>
      </label>
      <label className="block">
        <span className="label">Palavras que sugerem o modelo <span className="font-normal text-muted">(opcional, separadas por vírgula)</span></span>
        <input className="input" value={palavras} onChange={(e) => setPalavras(e.target.value)} aria-invalid={muitasChaves || erro?.field === "keywords"} aria-describedby="mc-chaves-h" />
        <span id="mc-chaves-h" className={`hint ${muitasChaves ? "!text-danger" : ""}`}>Até 5 palavras. {chaves.length ? `${chaves.length} agora.` : ""}</span>
      </label>
      <div className="rounded-lg bg-sunken/60 p-3 text-small text-ink-2">
        <p className="font-semibold text-ink">O que muda</p>
        <p className="mt-0.5">{chaves.length
          ? `Ao criar uma tarefa com ${chaves.map((c) => `"${c}"`).join(" ou ")} no título, o Board oferece este checklist com ${lista.length} ${lista.length === 1 ? "passo" : "passos"}.`
          : `O checklist com ${lista.length} ${lista.length === 1 ? "passo" : "passos"} fica disponível para escolher em qualquer tarefa.`}</p>
      </div>
      {erro && <p role="alert" className="text-small text-danger">{erro.text}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancelar</button>
        <button className="btn-primary" disabled={pending || excesso || muitasChaves}>{pending ? "Salvando…" : modelo ? "Salvar modelo" : "Criar modelo"}</button>
      </div>
    </form>
  );
}

/* ---------------- Etiquetas ---------------- */

export function Etiquetas({ etiquetas }: { etiquetas: Label[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [edit, setEdit] = useState<Label | null>(null);
  const [k, setK] = useState(0);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);
  const abrir = (l: Label | null) => { setEdit(l); setK((x) => x + 1); requestAnimationFrame(() => abrirModal(ref.current)); };
  const ativas = etiquetas.filter((l) => !l.archived);
  const aposentadas = etiquetas.filter((l) => l.archived);
  const aposentar = (id: string, v: boolean) => start(async () => {
    const r = await archiveLabel(id, v);
    setMsg(r.ok ? null : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  });
  return (
    <div className="mt-3 text-sm">
      {ativas.length ? (
        <ul className="flex flex-wrap gap-2">
          {ativas.map((l) => (
            <li key={l.id} className="flex items-center gap-1">
              <button type="button" className={`badge ${LABEL_CLASS[l.color]}`} onClick={() => abrir(l)} aria-label={`Editar etiqueta ${l.name}`}>{l.name}</button>
              <button type="button" className="btn-link text-small" disabled={pending} onClick={() => aposentar(l.id, true)} aria-label={`Aposentar etiqueta ${l.name}`}>Aposentar</button>
            </li>
          ))}
        </ul>
      ) : <p className="text-muted">Nenhuma etiqueta ainda.</p>}
      {aposentadas.length > 0 && (
        <details className="mt-2"><summary className="cursor-pointer text-small text-muted">Aposentadas ({aposentadas.length})</summary>
          <ul className="mt-1 space-y-1">{aposentadas.map((l) => <li key={l.id} className="flex items-center gap-2 text-small"><span className="flex-1 text-muted">{l.name}</span><button type="button" className="btn-link text-small" disabled={pending} onClick={() => aposentar(l.id, false)}>Reativar</button></li>)}</ul>
        </details>
      )}
      <button type="button" className="btn-ghost mt-3" onClick={() => abrir(null)}><Plus size={15} aria-hidden /> Nova etiqueta</button>
      <Aviso msg={msg} />
      <Modal dref={ref} title={edit ? "Editar etiqueta" : "Nova etiqueta"}>
        <EtiquetaForm key={k} etiqueta={edit} onDone={() => { ref.current?.close(); router.refresh(); }} onCancel={() => ref.current?.close()} />
      </Modal>
    </div>
  );
}

function EtiquetaForm({ etiqueta, onDone, onCancel }: { etiqueta: Label | null; onDone: () => void; onCancel: () => void }) {
  const [nome, setNome] = useState(etiqueta?.name ?? "");
  const [cor, setCor] = useState<LabelColor>(etiqueta?.color ?? "teal");
  const [erro, setErro] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault(); setErro(null);
      start(async () => {
        const r = etiqueta ? await updateLabel(etiqueta.id, nome, cor) : await createLabel(nome, cor);
        if (!r.ok) { setErro(r.error); return; }
        onDone();
      });
    }}>
      <label className="block">
        <span className="label">Nome *</span>
        <input className="input" required maxLength={30} value={nome} onChange={(e) => setNome(e.target.value)} aria-describedby="et-nome-h" />
        <span id="et-nome-h" className="hint">Até 30 letras.</span>
      </label>
      <fieldset>
        <legend className="label">Cor</legend>
        <div className="flex flex-wrap gap-2">
          {LABEL_COLORS.map((c) => (
            <label key={c} className={`badge cursor-pointer ${LABEL_CLASS[c]} ${cor === c ? "ring-2 ring-brand ring-offset-1" : ""}`}>
              <input type="radio" name="cor" value={c} className="sr-only" checked={cor === c} onChange={() => setCor(c)} />
              {LABEL_COLOR_NAME[c]}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-small text-muted">Prévia: <span className={`badge ${LABEL_CLASS[cor]}`}>{nome.trim() || "Etiqueta"}</span></p>
      {erro && <p role="alert" className="text-small text-danger">{erro}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancelar</button>
        <button className="btn-primary" disabled={pending}>{pending ? "Salvando…" : etiqueta ? "Salvar etiqueta" : "Criar etiqueta"}</button>
      </div>
    </form>
  );
}
