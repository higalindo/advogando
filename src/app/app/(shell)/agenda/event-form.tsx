"use client";
import { confirmarDescarte } from "@/components/app/descartar";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { saveEventAction } from "../../_actions/agenda";
import { ClienteCombobox } from "../processos/cliente-combobox";
import { DatePicker, feriadosPara, type FeriadoDia } from "@/components/app/date-picker";
import { ProcessoCombobox, acharProcesso, type ProcessoOpcao } from "./processo-combobox";
import { useRascunho, AvisoRascunho, chaveRascunho } from "./rascunho";

export type Opcao = { id: string; label: string };

export type EventDefaults = {
  id?: string;
  kind?: string;
  title?: string;
  date?: string;
  time?: string;
  endTime?: string;
  allDay?: boolean;
  processId?: string | null;
  clientId?: string | null;
  assignedTo?: string | null;
  location?: string | null;
  link?: string | null;
  description?: string | null;
};

/** Tipo de lançamento escolhido no diálogo da Agenda (Compromisso reúne reunião, perícia e outro). */
export type TipoLancamento = "audiencia" | "compromisso" | "atendimento" | "diligencia";

const KIND_OPCOES: [string, string][] = [
  ["audiencia", "Audiência"], ["reuniao", "Reunião"], ["pericia", "Perícia"],
  ["atendimento", "Atendimento"], ["diligencia", "Diligência"], ["outro", "Outro compromisso"],
];
const SUBTIPOS_COMPROMISSO: [string, string][] = [["reuniao", "Reunião"], ["pericia", "Perícia"], ["outro", "Outro"]];
const SUBTIPO_KEYS = SUBTIPOS_COMPROMISSO.map(([k]) => k);

const PLACEHOLDER: Record<string, string> = {
  audiencia: "Audiência de instrução",
  reuniao: "Reunião de alinhamento com o cliente",
  pericia: "Perícia médica no INSS",
  outro: "Retorno ao cliente",
  atendimento: "Atendimento: trazer contracheques",
  diligencia: "Protocolar petição e pedir certidão",
};
const BOTAO: Record<string, string> = {
  audiencia: "Criar audiência", atendimento: "Criar atendimento", diligencia: "Criar diligência",
};
const REPETE_PADRAO: Record<string, number> = { semanal: 8, quinzenal: 8, mensal: 6, anual: 5 };
const REPETE_MAX: Record<string, number> = { semanal: 52, quinzenal: 52, mensal: 24, anual: 10 };
const REPETE_UNIDADE: Record<string, string> = { semanal: "semanas", quinzenal: "quinzenas", mensal: "meses", anual: "anos" };

const addHour = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${String(Math.min(23, h + 1)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

type Campos = {
  kind: string; title: string; date: string; allDay: boolean; time: string; endTime: string; processId: string; clientId: string;
  assignedTo: string; location: string; link: string; description: string; rec: string; repeatCount: string;
};

/**
 * Formulário de compromisso (criar ou editar). Audiência exige processo e não se repete.
 * Dentro do diálogo da Agenda (`tipo`), o tipo vem do seletor de cima e o que se digita fica guardado
 * no navegador até salvar (rascunho). Sem término, o compromisso ocupa uma hora na grade.
 */
export function EventForm({ processos, membros, clientes = null, defaults = {}, userId, cancelHref, doneBase, tipo, feriados, onCancel }: {
  processos: ProcessoOpcao[]; membros: Opcao[]; defaults?: EventDefaults; userId: string;
  /** Clientes para o campo opcional "Cliente" (events.client_id). null = sem o campo (sem cliente.ver). */
  clientes?: Opcao[] | null;
  /** para onde vai ao cancelar */
  cancelHref: string;
  /** base da URL após salvar; recebe &d=<data>&abrir=evento:<id> */
  doneBase: string;
  /** Tipo de lançamento escolhido fora (diálogo da Agenda). Sem ele, aparece o seletor "Tipo" (edição). */
  tipo?: TipoLancamento;
  /** Feriados para marcar no calendário do campo Data. */
  feriados?: FeriadoDia[];
  /** Cancelar dentro de um diálogo (o diálogo fecha sozinho; o rascunho continua guardado). */
  onCancel?: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const form = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const editing = !!defaults.id;
  const noDialogo = !!tipo && !editing;

  const inicial = (): Campos => ({
    kind: defaults.kind && KIND_OPCOES.some(([k]) => k === defaults.kind) ? defaults.kind : "reuniao",
    title: defaults.title ?? "",
    date: defaults.date ?? "",
    allDay: defaults.allDay ?? (editing ? !defaults.time : false),
    time: defaults.time ?? "",
    // Do clique numa hora vazia: término já vem com +1h. Digitando o início, o término fica em branco (dura uma hora).
    endTime: defaults.endTime ?? (defaults.time && !editing ? addHour(defaults.time) : ""),
    processId: defaults.processId ?? "",
    clientId: defaults.clientId ?? "",
    assignedTo: defaults.assignedTo ?? userId,
    location: defaults.location ?? "",
    link: defaults.link ?? "",
    description: defaults.description ?? "",
    rec: "",
    repeatCount: "",
  });
  const [c, setC] = useState<Campos>(inicial);
  const set = <K extends keyof Campos>(k: K, v: Campos[K]) => { setC((o) => ({ ...o, [k]: v })); setDirty(true); setOk(null); };

  // Subtipo de "Compromisso" (reunião, perícia, outro); fora disso o tipo vem do seletor de cima.
  const subtipo = SUBTIPO_KEYS.includes(c.kind) ? c.kind : "reuniao";
  const kind = !tipo ? c.kind : tipo === "compromisso" ? subtipo : tipo;
  const repete = kind !== "audiencia";

  const { retomado, limpar } = useRascunho<Campos>(noDialogo ? chaveRascunho(userId, "evento") : null, c, dirty, (v) => {
    setC((o) => {
      const n = { ...o, ...v };
      // Data e hora vindas do clique na grade valem mais que as do rascunho.
      if (defaults.time) { n.date = o.date; n.time = o.time; n.endTime = o.endTime; n.allDay = false; }
      // Subtipo pedido na URL (?novo=pericia) vale mais que o do rascunho.
      if (defaults.kind) n.kind = o.kind;
      // Processo vindo da URL (?proc=) vale mais que o do rascunho.
      if (defaults.processId) n.processId = o.processId;
      // Rascunho com valores fora das opções (processo apagado, membro que saiu): volta ao padrão.
      if (n.processId && !acharProcesso(processos, n.processId)) n.processId = o.processId;
      if (!membros.some((m) => m.id === n.assignedTo)) n.assignedTo = o.assignedTo;
      if (clientes && n.clientId && !clientes.some((x) => x.id === n.clientId)) n.clientId = o.clientId;
      return n;
    });
    setDirty(true);
  });
  const recomecar = () => { limpar(); setC(inicial()); setDirty(false); setErr(null); };

  const fieldErr = (f: string) => (err?.field === f ? err.text : null);
  const errId = (f: string) => `${uid}-${f}-err`;
  const a11y = (f: string) => (err?.field === f ? { "aria-invalid": true as const, "aria-describedby": errId(f) } : {});
  const FieldErr = ({ f }: { f: string }) => (fieldErr(f) ? <p id={errId(f)} className="mt-1 text-xs text-danger">{fieldErr(f)}</p> : null);
  // Formulário novo: foco no título (o tipo já vem escolhido).
  useEffect(() => {
    if (!editing) form.current?.querySelector<HTMLInputElement>("input[name=title]")?.focus({ preventScroll: true });
  }, [editing]);

  const tribunal = acharProcesso(processos, c.processId)?.tribunal ?? null;
  const fer = feriados ? feriadosPara(feriados, tribunal) : [];

  const obrig = kind === "audiencia";
  const processoCampo = (
      <div className="text-sm">
        <ProcessoCombobox processos={processos} value={c.processId} onChange={(v) => set("processId", v)} id={`${uid}-process_id`}
          label={obrig ? "Processo" : "Processo (opcional)"} obrigatorio={obrig}
          error={fieldErr("process_id") ?? undefined} describedBy={fieldErr("process_id") ? errId("process_id") : undefined} />
        {obrig && !processos.length && (
          <p className="hint">Nenhum processo cadastrado. <Link href="/app/processos?novo=1" className="btn-link text-small">Cadastrar processo</Link></p>
        )}
      </div>
  );

  return (
    <form ref={form} className="grid gap-3 sm:grid-cols-2" noValidate
      // Editando na gaveta (sem rascunho): o Esc da gaveta pergunta antes de descartar.
      data-dirty={editing && dirty ? "true" : undefined}
      onChange={() => { setDirty(true); setOk(null); }}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("kind", kind);
        if (c.allDay) { fd.set("all_day", "1"); fd.delete("time"); fd.delete("end_time"); }
        else if (!c.time) { setErr({ text: "Informe a hora de início ou marque Dia inteiro.", field: "time" }); return; }
        if (!repete) { fd.delete("recurrence"); fd.delete("repeat_count"); }
        setErr(null);
        start(async () => {
          let r: Awaited<ReturnType<typeof saveEventAction>>;
          try {
            r = await saveEventAction(fd);
          } catch {
            setErr({ text: "Não foi possível salvar. Confira a conexão e tente de novo." });
            return;
          }
          if (!r.ok) {
            setErr({ text: r.error, field: r.field });
            if (r.field) form.current?.querySelector<HTMLElement>(`[name="${r.field}"], #${CSS.escape(`${uid}-${r.field}`)}`)?.focus();
            return;
          }
          setDirty(false);
          limpar();
          setOk(editing ? "Alterações salvas." : r.criados > 1 ? `${r.criados} compromissos criados.` : "Compromisso criado.");
          const date = String(fd.get("date") ?? "");
          router.push(`${doneBase}${doneBase.includes("?") ? "&" : "?"}${new URLSearchParams({ ...(date ? { d: date } : {}), abrir: `evento:${r.id}` })}`, { scroll: false });
        });
      }}>
      {editing && <input type="hidden" name="id" value={defaults.id} />}
      {retomado && <AvisoRascunho onReset={recomecar} className="sm:col-span-2" />}

      {!tipo ? (
        <label className="text-sm">
          <span className="label">Tipo</span>
          <select className="input" value={c.kind} onChange={(e) => set("kind", e.target.value)} {...a11y("kind")}>
            {KIND_OPCOES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <FieldErr f="kind" />
        </label>
      ) : tipo === "compromisso" ? (
        <fieldset className="text-sm sm:col-span-2">
          <legend className="label">Tipo de compromisso</legend>
          <div className="flex flex-wrap gap-1.5">
            {SUBTIPOS_COMPROMISSO.map(([k, l]) => (
              <label key={k} className={`btn-ghost cursor-pointer px-3 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 ${subtipo === k ? "border-ink bg-sunken" : ""}`}>
                <input type="radio" name="subtipo_ui" className="sr-only" checked={subtipo === k} onChange={() => set("kind", k)} />{l}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {processoCampo}

      <label className={`text-sm ${tipo ? "sm:col-span-2" : ""}`}>
        <span className="label">{kind === "diligencia" ? "O que será feito" : "Título"}</span>
        <input name="title" required maxLength={200} className="input" value={c.title} onChange={(e) => set("title", e.target.value)} {...a11y("title")}
          placeholder={PLACEHOLDER[kind] ?? PLACEHOLDER.outro} />
        <FieldErr f="title" />
      </label>

      <div className="grid grid-cols-[1fr_auto] items-end gap-3 sm:col-span-2">
        <div className="text-sm">
          <label className="label" htmlFor={`${uid}-date`}>Data</label>
          <DatePicker id={`${uid}-date`} name="date" label="Data" value={c.date} onChange={(v) => set("date", v)} feriados={fer}
            inputProps={{ required: true, ...a11y("date") }} />
          <FieldErr f="date" />
        </div>
        <label className="mb-2.5 flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={c.allDay} onChange={(e) => set("allDay", e.target.checked)} />
          Dia inteiro
        </label>
      </div>

      {!c.allDay && (
        <div className="grid grid-cols-2 gap-3 sm:col-span-2">
          <label className="text-sm">
            <span className="label">Início</span>
            <input name="time" type="time" required className="input" value={c.time} {...a11y("time")}
              onChange={(e) => { const v = e.target.value; setC((o) => ({ ...o, time: v, endTime: !v || (o.endTime && o.endTime <= v) ? "" : o.endTime })); setDirty(true); setOk(null); }} />
            <FieldErr f="time" />
          </label>
          <label className="text-sm">
            <span className="label">Término (opcional)</span>
            <input name="end_time" type="time" className="input" value={c.endTime} disabled={!c.time} min={c.time || undefined}
              onChange={(e) => set("endTime", e.target.value)} aria-describedby={`${uid}-fim-hint`} {...a11y("end_time")} />
            <FieldErr f="end_time" />
            <p id={`${uid}-fim-hint`} className="hint">{c.time ? "Em branco, fica com uma hora na agenda." : "Preencha o início primeiro."}</p>
          </label>
        </div>
      )}

      {clientes && (
        <div className="text-sm">
          <input type="hidden" name="client_campo" value="1" />
          <ClienteCombobox clients={clientes.map((x) => ({ id: x.id, name: x.label }))} value={c.clientId}
            onChange={(v) => set("clientId", v)}
            id={`${uid}-client_id`} label="Cliente (opcional)" error={fieldErr("client_id") ?? undefined}
            describedBy={fieldErr("client_id") ? errId("client_id") : undefined} />
        </div>
      )}

      <label className="text-sm">
        <span className="label">Responsável</span>
        <select name="assigned_to" className="input" value={c.assignedTo} onChange={(e) => set("assignedTo", e.target.value)} {...a11y("assigned_to")}>
          {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.label} (você)` : m.label}</option>)}
        </select>
        <FieldErr f="assigned_to" />
      </label>

      {!editing && repete && (
        <div className="grid grid-cols-2 gap-3 sm:col-span-2">
          <label className="text-sm">
            <span className="label">Repete (opcional)</span>
            <select name="recurrence" className="input" value={c.rec} onChange={(e) => set("rec", e.target.value)} {...a11y("recurrence")}>
              <option value="">Não se repete</option>
              <option value="semanal">Toda semana</option>
              <option value="quinzenal">A cada 2 semanas</option>
              <option value="mensal">Todo mês</option>
              <option value="anual">Todo ano</option>
            </select>
            <FieldErr f="recurrence" />
          </label>
          {c.rec && (
            <label className="text-sm">
              <span className="label">Quantas vezes (opcional)</span>
              <input name="repeat_count" type="number" min={2} max={REPETE_MAX[c.rec]} className="input" value={c.repeatCount}
                placeholder={String(REPETE_PADRAO[c.rec])} onChange={(e) => set("repeatCount", e.target.value)} {...a11y("repeat_count")} />
              <FieldErr f="repeat_count" />
              <p className="hint">Em branco: {REPETE_PADRAO[c.rec]} {REPETE_UNIDADE[c.rec]}. Máximo {REPETE_MAX[c.rec]}.</p>
            </label>
          )}
        </div>
      )}

      <details className="rounded-lg border border-line px-3 py-2 sm:col-span-2" open={!!(defaults.location || defaults.link || defaults.description) || undefined}>
        <summary className="cursor-pointer text-ui text-ink">Mais detalhes: local, link e observações</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="label">Local (opcional)</span>
            <input name="location" maxLength={300} className="input" value={c.location} onChange={(e) => set("location", e.target.value)} placeholder="Fórum, sala, endereço" {...a11y("location")} />
            <FieldErr f="location" />
          </label>
          <label className="text-sm">
            <span className="label">Link da sala (opcional)</span>
            <input name="link" type="url" inputMode="url" maxLength={500} className="input" value={c.link} onChange={(e) => set("link", e.target.value)} placeholder="https://" {...a11y("link")} />
            <FieldErr f="link" />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="label">Observações (opcional)</span>
            <textarea name="description" rows={2} maxLength={2000} className="input" value={c.description} onChange={(e) => set("description", e.target.value)}
              placeholder="Pauta, documentos a levar, quem precisa saber" {...a11y("description")} />
            <p className="hint">Ficam só aqui: não vão no lembrete nem no calendário assinado (Google, Outlook).</p>
          </label>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>{pending ? "Salvando…" : editing ? "Salvar alterações" : BOTAO[kind] ?? "Criar compromisso"}</button>
        <button type="button" className="btn-ghost" disabled={pending}
          onClick={() => {
            if (onCancel) { onCancel(); return; } // no diálogo o rascunho fica guardado
            if (!dirty) { router.push(cancelHref, { scroll: false }); return; }
            void confirmarDescarte().then((sim) => { if (sim) router.push(cancelHref, { scroll: false }); });
          }}>
          Cancelar
        </button>
        <span role="status" aria-live="polite" className={`text-small ${err ? "text-danger" : "text-brand-700"}`}>{err && !err.field ? err.text : ok}</span>
      </div>
    </form>
  );
}
