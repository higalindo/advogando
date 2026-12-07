"use client";
/**
 * Lançar prazo à mão dentro do diálogo da Agenda: cálculo pelo motor, prazo em dobro por "para quem corre",
 * prévia ao vivo do vencimento, processo com busca, calendário com feriados e rascunho guardado no navegador.
 * (Substitui o antigo DeadlineForm de components/app, com os mesmos campos e a mesma ação.)
 */
import { useRouter } from "@/lib/nav-painel";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { CalendarCheck2, Loader2 } from "lucide-react";
import { fmtBR } from "@/lib/prazos";
import { confirmar as perguntar } from "@/components/app/confirmar"; // "confirmar" já é um campo do formulário
import { PrazoExplicacao } from "@/components/prazo-explicacao";
import { DatePicker, feriadosPara, type FeriadoDia } from "@/components/app/date-picker";
import { DOBRO_OPCOES, type DobroPara, type Marco, type ModoPrazo, type PrazoManualResult } from "./prazo-manual";
import { createPrazoManualAction, previewPrazoManualAction } from "../../_actions/agenda";
import { ProcessoCombobox, acharProcesso, type ProcessoOpcao } from "./processo-combobox";
import { useRascunho, AvisoRascunho, chaveRascunho } from "./rascunho";

type MembroOpcao = { id: string; label: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

type Campos = {
  title: string; processId: string; tribunal: string; modo: ModoPrazo; marco: Marco; dataBase: string; dias: string;
  contagem: "uteis" | "corridos"; dobro: DobroPara; dataFim: string; assignedTo: string; notes: string; confirmar: boolean;
};

export function PrazoForm({ processos, membros, userId, socio, defaults = {}, doneBase, feriados = [], onCancel }: {
  processos: ProcessoOpcao[];
  membros: MembroOpcao[];
  userId: string;
  /** pode confirmar o prazo na hora (prazo.confirmar) */
  socio: boolean;
  defaults?: { processId?: string | null; title?: string; dataBase?: string };
  /** base da URL após salvar; recebe &d=<fatal>&abrir=prazo:<id> */
  doneBase: string;
  feriados?: FeriadoDia[];
  onCancel: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const [pending, start] = useTransition();
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);

  const inicial = (): Campos => ({
    title: defaults.title ?? "", processId: defaults.processId ?? "", tribunal: "", modo: "calcular", marco: "disponibilizacao",
    dataBase: defaults.dataBase ?? "", dias: "15", contagem: "uteis", dobro: "nao", dataFim: "", assignedTo: userId, notes: "", confirmar: true,
  });
  const [c, setC] = useState<Campos>(inicial);
  const set = <K extends keyof Campos>(k: K, v: Campos[K]) => { setC((o) => ({ ...o, [k]: v })); setDirty(true); };
  const { processId, tribunal, modo, marco, dataBase, dias, contagem, dobro, dataFim, confirmar } = c;

  const { retomado, limpar } = useRascunho<Campos>(chaveRascunho(userId, "prazo"), c, dirty, (v) => {
    setC((o) => {
      const n = { ...o, ...v };
      // Processo e data vindos da URL ("Lançar prazo" na página do processo) valem mais que os do rascunho.
      if (defaults.processId) n.processId = o.processId;
      if (defaults.dataBase) n.dataBase = o.dataBase;
      // Rascunho com processo apagado ou responsável que saiu da equipe: volta ao padrão.
      if (n.processId && !acharProcesso(processos, n.processId)) n.processId = o.processId;
      if (!membros.some((m) => m.id === n.assignedTo)) n.assignedTo = o.assignedTo;
      return n;
    });
    setDirty(true);
  });
  const recomecar = () => { limpar(); setC(inicial()); setDirty(false); setErr(null); };

  const [preview, setPreview] = useState<{ r: PrazoManualResult; tribunal: string | null } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [calculando, setCalculando] = useState(false);
  const seq = useRef(0);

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
  useEffect(() => { tituloRef.current?.focus({ preventScroll: true }); }, []);
  const procTribunal = acharProcesso(processos, processId)?.tribunal ?? null;
  const fer = feriadosPara(feriados, processId ? procTribunal : tribunal || null);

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
    <form className="grid gap-4 lg:grid-cols-[1fr_minmax(0,20rem)]" noValidate
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("modo", modo); fd.set("marco", marco); fd.set("contagem", contagem); fd.set("dobro_para", modo === "data" ? "nao" : dobro);
        fd.set("confirmar", podeConfirmar && confirmar ? "1" : "0");
        const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        const fimPrev = modo === "data" ? (ISO.test(dataFim) ? dataFim : undefined) : (!calculando ? preview?.r.dataFim : undefined);
        if (fimPrev && fimPrev < hoje && !(await perguntar({ titulo: "Lançar mesmo assim?", texto: `O vencimento (${fmtBR(fimPrev)}) já passou.`, ok: "Lançar" }))) return;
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
            if (r.field) document.querySelector<HTMLElement>(`[data-df="${uid}"] [name="${r.field}"], #${CSS.escape(`${uid}-${r.field}`)}`)?.focus();
            return;
          }
          setDirty(false);
          limpar();
          const fim = preview?.r.dataFim;
          router.push(`${doneBase}${doneBase.includes("?") ? "&" : "?"}${new URLSearchParams({ ...(fim ? { d: fim } : {}), abrir: `prazo:${r.id}` })}`, { scroll: false });
        });
      }}>
      <div className="grid content-start gap-3 sm:grid-cols-2" data-df={uid}>
        {retomado && <AvisoRascunho onReset={recomecar} className="sm:col-span-2" />}

        <div className="text-sm sm:col-span-2">
          <ProcessoCombobox processos={processos} value={processId} onChange={(v) => set("processId", v)} id={`${uid}-process_id`}
            label="Processo" placeholderVazio="Sem processo (fica a confirmar)"
            error={err?.field === "process_id" ? err.text : undefined} describedBy={`${uid}-proc-hint`} />
          <p id={`${uid}-proc-hint`} className="hint">{processId ? `Feriados do ${procTribunal ?? "tribunal do processo"} entram na conta.` : "Sem processo o prazo nasce a confirmar. Informe o tribunal para os feriados entrarem na conta."}</p>
        </div>

        <label className="text-sm sm:col-span-2">
          <span className="label">O que precisa ser feito</span>
          <input ref={tituloRef} name="title" required maxLength={200} className="input" value={c.title} onChange={(e) => set("title", e.target.value)}
            placeholder="Contestação, apelação, manifestação sobre o laudo" {...a11y("title")} />
          {fieldErr("title")}
        </label>

        {!processId && (
          <label className="text-sm">
            <span className="label">Tribunal</span>
            <input name="tribunal" className="input uppercase" maxLength={10} value={tribunal} onChange={(e) => set("tribunal", e.target.value.toUpperCase())} placeholder="TJSP, TRF3, TRT2" {...a11y("tribunal")} />
            {fieldErr("tribunal")}
          </label>
        )}

        <fieldset className="sm:col-span-2">
          <legend className="label">Como chegar à data</legend>
          <div className="flex flex-wrap gap-2">
            {([["calcular", "Calcular pela contagem"], ["data", "Já sei a data fatal"]] as const).map(([v, l]) => (
              <label key={v} className={`btn-ghost cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 ${modo === v ? "border-ink bg-sunken" : ""}`}>
                <input type="radio" name="modo_ui" className="sr-only" checked={modo === v} onChange={() => set("modo", v)} />{l}
              </label>
            ))}
          </div>
        </fieldset>

        {modo === "calcular" ? (
          <>
            <label className="text-sm">
              <span className="label">A contagem parte de</span>
              <select className="input" value={marco} onChange={(e) => set("marco", e.target.value as Marco)}>
                <option value="disponibilizacao">Disponibilização no DJEN</option>
                <option value="intimacao">Intimação ou ciência (portal, oficial, carta)</option>
              </select>
            </label>
            <div className="text-sm">
              <label className="label" htmlFor={`${uid}-data_base`}>{marco === "intimacao" ? "Data da intimação" : "Data da disponibilização"}</label>
              <DatePicker id={`${uid}-data_base`} name="data_base" label={marco === "intimacao" ? "Data da intimação" : "Data da disponibilização"}
                value={dataBase} onChange={(v) => set("dataBase", v)} feriados={fer} inputProps={{ required: true, ...a11y("data_base") }} />
              {fieldErr("data_base")}
              {marco === "disponibilizacao" && <p className="hint">O dia em que o texto saiu no DJEN. Tem só a data da publicação? Use o dia útil anterior a ela.</p>}
            </div>
            <label className="text-sm">
              <span className="label">Prazo em dias</span>
              <input name="dias" type="number" inputMode="numeric" min={1} max={365} step={1} required className="input" value={dias} onChange={(e) => set("dias", e.target.value)} {...a11y("dias")} />
              {fieldErr("dias")}
            </label>
            <fieldset className="text-sm">
              <legend className="label">Contagem</legend>
              <div className="inline-flex rounded-lg border border-line bg-sunken p-0.5">
                {([["uteis", "Dias úteis"], ["corridos", "Dias corridos"]] as const).map(([v, l]) => (
                  <label key={v} className={`cursor-pointer rounded-md px-3 py-1.5 text-ui has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 ${contagem === v ? "bg-sheet text-ink shadow-raised" : "text-ink-2 hover:text-ink"}`}>
                    <input type="radio" name="contagem_ui" className="sr-only" checked={contagem === v} onChange={() => set("contagem", v)} />{l}
                  </label>
                ))}
              </div>
              <p className="hint">{contagem === "uteis" ? "Regra do CPC (art. 219)." : "Penal e alguns prazos materiais (CPP, art. 798)."}</p>
            </fieldset>
            <details className="rounded-lg border border-line px-3 py-2 sm:col-span-2" open={dobro !== "nao" || undefined}>
              <summary className="cursor-pointer text-sm"><span className="font-semibold">Prazo em dobro?</span> <span className="text-ink-2">{dobro === "nao" ? "Sem dobro" : `Em dobro: ${dobroLabel}`}</span></summary>
              <fieldset className="mt-2 space-y-1.5">
                <legend className="text-xs text-muted">Para quem corre este prazo (dobra só se o seu cliente for uma destas partes)</legend>
                {DOBRO_OPCOES.map((o) => (
                  <label key={o.v} className="flex items-start gap-2 text-sm">
                    <input type="radio" name="dobro_ui" className="mt-0.5 size-4" checked={dobro === o.v} onChange={() => set("dobro", o.v)} />
                    <span>{o.label}{o.fund && <span className="text-xs text-muted"> · {o.fund}</span>}</span>
                  </label>
                ))}
              </fieldset>
            </details>
          </>
        ) : (
          <div className="text-sm">
            <label className="label" htmlFor={`${uid}-data_fim`}>Data fatal</label>
            <DatePicker id={`${uid}-data_fim`} name="data_fim" label="Data fatal" value={dataFim} onChange={(v) => set("dataFim", v)} feriados={fer}
              inputProps={{ required: true, ...a11y("data_fim") }} />
            {fieldErr("data_fim")}
          </div>
        )}

        <label className="text-sm">
          <span className="label">Responsável</span>
          <select name="assigned_to" className="input" value={c.assignedTo} onChange={(e) => set("assignedTo", e.target.value)} {...a11y("assigned_to")}>
            {membros.map((m) => <option key={m.id} value={m.id}>{m.id === userId ? `${m.label} (você)` : m.label}</option>)}
          </select>
          {fieldErr("assigned_to")}
        </label>

        <label className="text-sm sm:col-span-2">
          <span className="label">Observações (opcional)</span>
          <textarea name="notes" rows={2} maxLength={2000} className="input" value={c.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Ex.: prazo fixado pelo juiz no despacho de 03/12" />
        </label>

        {socio ? (
          <label className={`flex items-start gap-2 text-sm sm:col-span-2 ${podeConfirmar ? "" : "text-muted"}`}>
            <input type="checkbox" className="mt-0.5 size-4" checked={podeConfirmar && confirmar} disabled={!podeConfirmar} onChange={(e) => set("confirmar", e.target.checked)} />
            <span>Já conferi: confirmar agora (vai para a Agenda e o Board).{!podeConfirmar && " Escolha o processo para confirmar na hora."}</span>
          </label>
        ) : (
          <p className="text-xs text-muted sm:col-span-2">O prazo entra a confirmar e um(a) sócio(a) é avisado para conferir.</p>
        )}

        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button className="btn-primary" disabled={pending || !pronto}>{pending ? "Lançando…" : "Lançar prazo"}</button>
          <button type="button" className="btn-ghost" disabled={pending} onClick={onCancel}>Cancelar</button>
          {err && !err.field && <span role="alert" className="text-sm text-danger">{err.text}</span>}
        </div>
      </div>

      <aside aria-live="polite" aria-busy={calculando} className="rounded-2xl border border-line bg-sunken p-5 text-small lg:sticky lg:top-0 lg:self-start">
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
