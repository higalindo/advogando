"use client";
/**
 * Lançar prazo à mão (item 34): cálculo pelo motor, prazo em dobro por "para quem corre"
 * e prévia ao vivo do vencimento antes de salvar. Rota: /app/agenda?novo=prazo
 */
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { CalendarCheck2, Loader2 } from "lucide-react";
import { fmtBR } from "@/lib/prazos";
import { PrazoExplicacao } from "@/components/prazo-explicacao";
import { DOBRO_OPCOES, type DobroPara, type Marco, type ModoPrazo, type PrazoManualResult } from "@/app/app/(shell)/agenda/prazo-manual";
import { createPrazoManualAction, previewPrazoManualAction } from "@/app/app/_actions/agenda";

export type ProcessoOpcao = { id: string; label: string; tribunal?: string | null };
export type MembroOpcao = { id: string; label: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function DeadlineForm({ processos, membros, userId, socio, defaults = {}, cancelHref, doneBase }: {
  processos: ProcessoOpcao[];
  membros: MembroOpcao[];
  userId: string;
  socio: boolean;
  defaults?: { processId?: string | null; title?: string; dataBase?: string };
  cancelHref: string;
  /** base da URL após salvar; recebe &d=<fatal>&abrir=prazo:<id> */
  doneBase: string;
}) {
  const router = useRouter();
  const uid = useId();
  const [pending, start] = useTransition();
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);

  const [processId, setProcessId] = useState(defaults.processId ?? "");
  const [tribunal, setTribunal] = useState("");
  const [modo, setModo] = useState<ModoPrazo>("calcular");
  const [marco, setMarco] = useState<Marco>("disponibilizacao");
  const [dataBase, setDataBase] = useState(defaults.dataBase ?? "");
  const [dias, setDias] = useState("15");
  const [contagem, setContagem] = useState<"uteis" | "corridos">("uteis");
  const [dobro, setDobro] = useState<DobroPara>("nao");
  const [dataFim, setDataFim] = useState("");
  const [confirmar, setConfirmar] = useState(true);

  const [preview, setPreview] = useState<{ r: PrazoManualResult; tribunal: string | null } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [calculando, setCalculando] = useState(false);
  const seq = useRef(0);

  // O que falta para calcular (mensagem específica em vez de um aviso genérico).
  const anoOk = (s: string) => ISO.test(s) && Number(s.slice(0, 4)) >= 2000 && Number(s.slice(0, 4)) <= 2100;
  const diasTxt = dias.trim();
  const motivo: string | null = modo === "data"
    ? (!dataFim ? "Informe a data fatal." : !anoOk(dataFim) ? "Use uma data entre 2000 e 2100." : null)
    : !dataBase ? "Informe a data e o número de dias para ver o vencimento."
      : !anoOk(dataBase) ? "Use uma data entre 2000 e 2100."
        : !diasTxt ? "Informe o número de dias."
          : !/^-?\d+$/.test(diasTxt) ? "Use um número inteiro de dias, sem vírgula (ex.: 15)."
            : Number(diasTxt) < 1 ? "O prazo precisa ter pelo menos 1 dia."
              : Number(diasTxt) > 365 ? "O prazo pode ter no máximo 365 dias." : null;
  const pronto = !motivo;
  const tituloRef = useRef<HTMLInputElement>(null);
  // Aberto pelo "+ Novo" ou pelo botão da Agenda: foco no primeiro campo.
  useEffect(() => { tituloRef.current?.focus({ preventScroll: true }); }, []);
  const procTribunal = processos.find((p) => p.id === processId)?.tribunal ?? null;

  // Prévia ao vivo (com espera curta para não chamar o servidor a cada tecla)
  useEffect(() => {
    if (!pronto) { setPreview(null); setPreviewErr(null); return; }
    const my = ++seq.current;
    setCalculando(true);
    const t = setTimeout(async () => {
      const r = await previewPrazoManualAction({
        processId: processId || null, tribunal: processId ? null : tribunal || null, modo, marco,
        dataBase: dataBase || null, dias: Number(dias) || null, contagem, dobroPara: modo === "data" ? "nao" : dobro, dataFim: dataFim || null,
      }).catch(() => ({ ok: false as const, error: "Não foi possível calcular agora." }));
      if (my !== seq.current) return;
      setCalculando(false);
      if (r.ok) { setPreview({ r: r.result, tribunal: r.tribunal }); setPreviewErr(null); }
      else { setPreview(null); setPreviewErr(r.error); }
    }, 350);
    return () => clearTimeout(t);
  }, [pronto, processId, tribunal, modo, marco, dataBase, dias, contagem, dobro, dataFim]);

  const errId = (f: string) => `${uid}-${f}-err`;
  const a11y = (f: string) => (err?.field === f ? { "aria-invalid": true as const, "aria-describedby": errId(f) } : {});
  const fieldErr = (f: string) => (err?.field === f ? <p id={errId(f)} className="mt-1 text-xs text-danger">{err.text}</p> : null);
  const dobroLabel = DOBRO_OPCOES.find((o) => o.v === dobro)?.label ?? "Não";
  const podeConfirmar = socio && !!processId;

  return (
    <form className="grid gap-4 lg:grid-cols-[1fr_minmax(0,22rem)]" noValidate
      onChange={() => setDirty(true)}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        // Data fatal informada direto: não há contagem, então não marca "em dobro" no prazo.
        fd.set("modo", modo); fd.set("marco", marco); fd.set("contagem", contagem); fd.set("dobro_para", modo === "data" ? "nao" : dobro);
        fd.set("confirmar", podeConfirmar && confirmar ? "1" : "0");
        // Vencimento no passado costuma ser data digitada errada: confirma antes de lançar.
        const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        // Data fatal digitada vale direto; a prévia só se já estiver atualizada (não a de antes da última mudança).
        const fimPrev = modo === "data" ? (ISO.test(dataFim) ? dataFim : undefined) : (!calculando ? preview?.r.dataFim : undefined);
        if (fimPrev && fimPrev < hoje && !window.confirm(`O vencimento (${fmtBR(fimPrev)}) já passou. Lançar mesmo assim?`)) return;
        setErr(null);
        start(async () => {
          let r: Awaited<ReturnType<typeof createPrazoManualAction>>;
          try {
            r = await createPrazoManualAction(fd);
          } catch {
            setErr({ text: "Não foi possível lançar o prazo. Confira a conexão e tente de novo." });
            return;
          }
          if (!r.ok) {
            setErr({ text: r.error, field: r.field });
            if (r.field) document.querySelector<HTMLElement>(`[data-df="${uid}"] [name="${r.field}"]`)?.focus();
            return;
          }
          setDirty(false);
          const fim = preview?.r.dataFim;
          router.push(`${doneBase}${doneBase.includes("?") ? "&" : "?"}${new URLSearchParams({ ...(fim ? { d: fim } : {}), abrir: `prazo:${r.id}` })}`, { scroll: false });
        });
      }}>
      <div className="grid gap-3 sm:grid-cols-2" data-df={uid}>
        <label className="text-sm sm:col-span-2">
          <span className="label">Nome do prazo</span>
          <input ref={tituloRef} name="title" required maxLength={200} className="input" defaultValue={defaults.title ?? ""} placeholder="Contestação, Apelação, Manifestação sobre laudo" {...a11y("title")} />
          {fieldErr("title")}
        </label>

        <label className="text-sm sm:col-span-2">
          <span className="label">Processo</span>
          <select name="process_id" className="input" value={processId} onChange={(e) => setProcessId(e.target.value)} {...a11y("process_id")}>
            <option value="">Sem processo (fica a confirmar)</option>
            {processos.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          {fieldErr("process_id")}
          <p className="hint">{processId ? `Feriados do ${procTribunal ?? "tribunal do processo"} entram na conta.` : "Sem processo o prazo nasce a confirmar. Informe o tribunal para os feriados entrarem na conta."}</p>
        </label>

        {!processId && (
          <label className="text-sm">
            <span className="label">Tribunal</span>
            <input name="tribunal" className="input uppercase" maxLength={10} value={tribunal} onChange={(e) => setTribunal(e.target.value.toUpperCase())} placeholder="TJSP, TRF3, TRT2" {...a11y("tribunal")} />
            {fieldErr("tribunal")}
          </label>
        )}

        <fieldset className="sm:col-span-2">
          <legend className="label">Como chegar à data</legend>
          <div className="flex flex-wrap gap-2">
            {([["calcular", "Calcular pela contagem"], ["data", "Já sei a data fatal"]] as const).map(([v, l]) => (
              <label key={v} className={`btn-ghost cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 ${modo === v ? "border-ink bg-sunken" : ""}`}>
                <input type="radio" name="modo_ui" className="sr-only" checked={modo === v} onChange={() => setModo(v)} />{l}
              </label>
            ))}
          </div>
        </fieldset>

        {modo === "calcular" ? (
          <>
            <label className="text-sm">
              <span className="label">A contagem parte de</span>
              <select className="input" value={marco} onChange={(e) => setMarco(e.target.value as Marco)}>
                <option value="disponibilizacao">Disponibilização no DJEN</option>
                <option value="intimacao">Intimação ou ciência (portal, oficial, carta)</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="label">{marco === "intimacao" ? "Data da intimação" : "Data de disponibilização"}</span>
              <input name="data_base" type="date" required className="input" value={dataBase} onChange={(e) => setDataBase(e.target.value)} {...a11y("data_base")} />
              {fieldErr("data_base")}
            </label>
            <label className="text-sm">
              <span className="label">Prazo (dias)</span>
              <input name="dias" type="number" inputMode="numeric" min={1} max={365} step={1} required className="input" value={dias} onChange={(e) => setDias(e.target.value)} {...a11y("dias")} />
              {fieldErr("dias")}
            </label>
            <label className="text-sm">
              <span className="label">Contagem</span>
              <select className="input" value={contagem} onChange={(e) => setContagem(e.target.value as "uteis" | "corridos")}>
                <option value="uteis">Dias úteis (CPC, art. 219)</option>
                <option value="corridos">Dias corridos (penal, CPP art. 798)</option>
              </select>
            </label>
            <details className="rounded-lg border border-line px-3 py-2 sm:col-span-2" open={dobro !== "nao"}>
              <summary className="cursor-pointer text-sm"><span className="font-semibold">Prazo em dobro?</span> <span className="text-ink-2">{dobro === "nao" ? "Não" : `Sim · ${dobroLabel}`}</span></summary>
              <fieldset className="mt-2 space-y-1.5">
                <legend className="text-xs text-muted">Para quem corre o prazo</legend>
                {DOBRO_OPCOES.map((o) => (
                  <label key={o.v} className="flex items-start gap-2 text-sm">
                    <input type="radio" name="dobro_ui" className="mt-0.5 size-4" checked={dobro === o.v} onChange={() => setDobro(o.v)} />
                    <span>{o.label}{o.fund && <span className="text-xs text-muted"> · {o.fund}</span>}</span>
                  </label>
                ))}
              </fieldset>
            </details>
          </>
        ) : (
          <label className="text-sm">
            <span className="label">Data fatal</span>
            <input name="data_fim" type="date" required className="input" value={dataFim} onChange={(e) => setDataFim(e.target.value)} {...a11y("data_fim")} />
            {fieldErr("data_fim")}
          </label>
        )}

        <label className="text-sm">
          <span className="label">Responsável</span>
          <select name="assigned_to" className="input" defaultValue={userId} {...a11y("assigned_to")}>
            {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.label} (você)` : m.label}</option>)}
          </select>
          {fieldErr("assigned_to")}
        </label>

        <label className="text-sm sm:col-span-2">
          <span className="label">Observações</span>
          <textarea name="notes" rows={2} maxLength={2000} className="input" placeholder="Ex.: prazo fixado pelo juiz no despacho de 03/12" />
        </label>

        {socio ? (
          <label className={`flex items-start gap-2 text-sm sm:col-span-2 ${podeConfirmar ? "" : "text-muted"}`}>
            <input type="checkbox" className="mt-0.5 size-4" checked={podeConfirmar && confirmar} disabled={!podeConfirmar} onChange={(e) => setConfirmar(e.target.checked)} />
            <span>Já conferi: confirmar agora (vai para a Agenda e o Board).{!podeConfirmar && " Escolha o processo para confirmar na hora."}</span>
          </label>
        ) : (
          <p className="text-xs text-muted sm:col-span-2">O prazo entra a confirmar e um sócio é avisado para conferir.</p>
        )}

        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button className="btn-primary" disabled={pending || !pronto}>{pending ? "Lançando…" : "Lançar prazo"}</button>
          <button type="button" className="btn-ghost" disabled={pending}
            onClick={() => { if (dirty && !window.confirm("Descartar o prazo preenchido?")) return; router.push(cancelHref, { scroll: false }); }}>
            Cancelar
          </button>
          {err && !err.field && <span role="alert" className="text-sm text-danger">{err.text}</span>}
        </div>
      </div>

      {/* Prévia ao vivo */}
      <aside aria-live="polite" aria-busy={calculando} className="rounded-2xl border border-line bg-sunken p-5 text-small lg:sticky lg:top-20 lg:self-start">
        <p className="eyebrow flex items-center gap-1.5"><CalendarCheck2 size={14} aria-hidden />Prévia</p>
        {!pronto ? (
          <p className="mt-2 text-muted">{motivo}</p>
        ) : previewErr ? (
          <p className="mt-2 text-danger">{previewErr}</p>
        ) : !preview ? (
          <p className="mt-2 flex items-center gap-2 text-muted"><Loader2 size={14} className="animate-spin" aria-hidden />Calculando…</p>
        ) : (
          <div className={`mt-2 space-y-3 ${calculando ? "opacity-60" : ""}`}>
            <div>
              <p className="text-caption text-muted">Vence em</p>
              <p className="mt-0.5 text-heading tabular-nums text-ink">{fmtBR(preview.r.dataFim)}</p>
              {preview.r.metaInterna !== preview.r.dataFim && <p className="text-ink-2">Meta interna: <strong className="tabular-nums">{fmtBR(preview.r.metaInterna)}</strong></p>}
              <p className="mt-1 text-caption text-muted">{preview.tribunal ? `Feriados nacionais e do ${preview.tribunal}.` : "Só feriados nacionais (informe o tribunal)."}</p>
            </div>
            <p className="text-ink-2">{preview.r.resumo}</p>
            {modo === "calcular" ? <PrazoExplicacao steps={preview.r.steps} avisos={preview.r.avisos} compact /> : preview.r.avisos.map((a) => <p key={a} className="rounded-lg border border-warn/30 bg-warn-50 px-3 py-2 text-small text-ink">{a}</p>)}
          </div>
        )}
      </aside>
    </form>
  );
}
