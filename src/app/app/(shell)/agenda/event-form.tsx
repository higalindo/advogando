"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { saveEventAction } from "../../_actions/agenda";
import { ClienteCombobox } from "../processos/cliente-combobox";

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

const KIND_OPCOES: [string, string][] = [
  ["audiencia", "Audiência"], ["reuniao", "Reunião"], ["pericia", "Perícia"],
  ["atendimento", "Atendimento"], ["diligencia", "Diligência"], ["outro", "Outro compromisso"],
];

const addHour = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${String(Math.min(23, h + 1)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

/**
 * Formulário de compromisso (criar ou editar). Campos mudam por tipo: audiência exige processo.
 * "Cancelar" pede confirmação se algo foi preenchido.
 */
export function EventForm({ processos, membros, clientes = null, defaults = {}, userId, cancelHref, doneBase }: {
  processos: Opcao[]; membros: Opcao[]; defaults?: EventDefaults; userId: string;
  /** Clientes para o campo opcional "Cliente" (events.client_id). null = sem o campo (sem cliente.ver). */
  clientes?: Opcao[] | null;
  /** para onde vai ao cancelar */
  cancelHref: string;
  /** base da URL após salvar; recebe &d=<data>&abrir=evento:<id> */
  doneBase: string;
}) {
  const router = useRouter();
  const uid = useId();
  const form = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [kind, setKind] = useState(defaults.kind && KIND_OPCOES.some(([k]) => k === defaults.kind) ? defaults.kind : "reuniao");
  const [allDay, setAllDay] = useState(defaults.allDay ?? !defaults.time);
  const [time, setTime] = useState(defaults.time ?? "");
  const [endTime, setEndTime] = useState(defaults.endTime ?? (defaults.time ? addHour(defaults.time) : ""));
  const [rec, setRec] = useState("");
  const [clientId, setClientId] = useState(defaults.clientId ?? "");
  const editing = !!defaults.id;
  const fieldErr = (f: string) => (err?.field === f ? err.text : null);
  const errId = (f: string) => `${uid}-${f}-err`;
  const a11y = (f: string) => (err?.field === f ? { "aria-invalid": true as const, "aria-describedby": errId(f) } : {});
  const FieldErr = ({ f }: { f: string }) => (fieldErr(f) ? <p id={errId(f)} className="mt-1 text-xs text-danger">{fieldErr(f)}</p> : null);
  // Formulário novo: foco no título (o tipo já vem escolhido pelo "+ Novo" ou pelos atalhos).
  useEffect(() => {
    if (!editing) form.current?.querySelector<HTMLInputElement>("input[name=title]")?.focus({ preventScroll: true });
  }, [editing]);

  return (
    <form ref={form} className="grid gap-3 sm:grid-cols-2" noValidate
      onChange={() => { setDirty(true); setOk(null); }}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        if (allDay) { fd.set("all_day", "1"); fd.delete("time"); fd.delete("end_time"); }
        else if (!time) { setErr({ text: "Informe a hora de início ou marque Dia inteiro.", field: "time" }); return; }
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
            if (r.field) form.current?.querySelector<HTMLElement>(`[name="${r.field}"]`)?.focus();
            return;
          }
          setDirty(false);
          setOk(editing ? "Alterações salvas." : r.criados > 1 ? `${r.criados} compromissos criados.` : "Compromisso criado.");
          const date = String(fd.get("date") ?? "");
          router.push(`${doneBase}${doneBase.includes("?") ? "&" : "?"}${new URLSearchParams({ ...(date ? { d: date } : {}), abrir: `evento:${r.id}` })}`, { scroll: false });
        });
      }}>
      {editing && <input type="hidden" name="id" value={defaults.id} />}

      <label className="text-sm">
        <span className="label">Tipo</span>
        <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)} {...a11y("kind")}>
          {KIND_OPCOES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <FieldErr f="kind" />
      </label>

      <label className="text-sm">
        <span className="label">Título</span>
        <input name="title" required maxLength={200} className="input" defaultValue={defaults.title ?? ""} {...a11y("title")}
          placeholder={kind === "audiencia" ? "Audiência de conciliação" : kind === "atendimento" ? "Atendimento: Maria Souza" : "Reunião com o cliente"} />
        <FieldErr f="title" />
      </label>

      <div className="grid grid-cols-[1fr_auto] items-end gap-3 sm:col-span-2">
        <label className="text-sm">
          <span className="label">Data</span>
          <input name="date" type="date" required className="input" defaultValue={defaults.date ?? ""} {...a11y("date")} />
          <FieldErr f="date" />
        </label>
        <label className="mb-2.5 flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
          Dia inteiro
        </label>
      </div>

      {!allDay && (
        <div className="grid grid-cols-2 gap-3 sm:col-span-2">
          <label className="text-sm">
            <span className="label">Início</span>
            <input name="time" type="time" required className="input" value={time} {...a11y("time")}
              onChange={(e) => { const v = e.target.value; if (!endTime || endTime <= time) setEndTime(v ? addHour(v) : ""); setTime(v); }} />
            <FieldErr f="time" />
          </label>
          <label className="text-sm">
            <span className="label">Término</span>
            <input name="end_time" type="time" className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} {...a11y("end_time")} />
            <FieldErr f="end_time" />
          </label>
        </div>
      )}

      <label className="text-sm">
        <span className="label">Processo{kind === "audiencia" ? " (obrigatório)" : ""}</span>
        <select name="process_id" className="input" defaultValue={defaults.processId ?? ""} required={kind === "audiencia"} {...a11y("process_id")}>
          <option value="">{kind === "audiencia" ? "Escolha o processo" : "Sem processo"}</option>
          {processos.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <FieldErr f="process_id" />
        {kind === "audiencia" && !processos.length && (
          <p className="hint">Nenhum processo cadastrado. <Link href="/app/processos?novo=1" className="btn-link text-small">Cadastrar processo</Link></p>
        )}
      </label>

      {clientes && (
        <div className="text-sm">
          <input type="hidden" name="client_campo" value="1" />
          <ClienteCombobox clients={clientes.map((c) => ({ id: c.id, name: c.label }))} value={clientId}
            onChange={(v) => { setClientId(v); setDirty(true); setOk(null); }}
            id={`${uid}-cliente`} label="Cliente (opcional)" error={fieldErr("client_id") ?? undefined}
            describedBy={fieldErr("client_id") ? errId("client_id") : undefined} />
          <FieldErr f="client_id" />
        </div>
      )}

      <label className="text-sm">
        <span className="label">Responsável</span>
        <select name="assigned_to" className="input" defaultValue={defaults.assignedTo ?? userId} {...a11y("assigned_to")}>
          {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.label} (você)` : m.label}</option>)}
        </select>
        <FieldErr f="assigned_to" />
      </label>

      <details className="rounded-lg border border-line px-3 py-2 sm:col-span-2" open={!!(defaults.location || defaults.link || defaults.description)}>
        <summary className="cursor-pointer text-ui text-ink">Mais detalhes: local, link e observações</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="label">Local</span>
            <input name="location" maxLength={300} className="input" defaultValue={defaults.location ?? ""} placeholder="Fórum, sala, endereço" {...a11y("location")} />
            <FieldErr f="location" />
          </label>
          <label className="text-sm">
            <span className="label">Link</span>
            <input name="link" type="url" inputMode="url" maxLength={500} className="input" defaultValue={defaults.link ?? ""} placeholder="https://" {...a11y("link")} />
            <FieldErr f="link" />
          </label>
          <label className="text-sm sm:col-span-2">
            <span className="label">Observações</span>
            <textarea name="description" rows={2} maxLength={2000} className="input" defaultValue={defaults.description ?? ""} {...a11y("description")} />
            <p className="hint">Observações não vão para o calendário assinado (Google, Outlook).</p>
          </label>
        </div>
      </details>

      {!editing && (
        <div className="grid grid-cols-2 gap-3 sm:col-span-2">
          <label className="text-sm">
            <span className="label">Repetir</span>
            <select name="recurrence" className="input" value={rec} onChange={(e) => setRec(e.target.value)}>
              <option value="">Não repete</option>
              <option value="semanal">Toda semana</option>
              <option value="quinzenal">A cada 2 semanas</option>
              <option value="mensal">Todo mês</option>
            </select>
          </label>
          {rec && (
            <label className="text-sm">
              <span className="label">Quantas vezes</span>
              <input name="repeat_count" type="number" min={2} max={rec === "mensal" ? 24 : 52} defaultValue={rec === "mensal" ? 6 : 8} className="input" {...a11y("repeat_count")} />
              <FieldErr f="repeat_count" />
            </label>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>{pending ? "Salvando…" : editing ? "Salvar alterações" : "Criar compromisso"}</button>
        <button type="button" className="btn-ghost" disabled={pending}
          onClick={() => { if (dirty && !window.confirm("Descartar o que foi preenchido?")) return; router.push(cancelHref, { scroll: false }); }}>
          Cancelar
        </button>
        <span role="status" aria-live="polite" className={`text-small ${err ? "text-danger" : "text-brand-700"}`}>{err && !err.field ? err.text : ok}</span>
      </div>
    </form>
  );
}
