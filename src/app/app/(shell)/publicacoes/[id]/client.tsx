"use client";
import { useId, useState, useTransition } from "react";
import { Check, ChevronDown, Copy, Quote, ShieldCheck } from "lucide-react";
import { setManualDeadline } from "../../../actions";
import { recalcularPrazo, marcarConferido, definirCategoria, marcarSegundaConferencia } from "@/app/app/_actions/publicacoes";
import { regraDobro } from "@/lib/prazos";
import type { Rito } from "@/lib/prazos-legais";
import { DOBRO, DOBRO_ORDEM, dobroResumo, type DobroMotivo } from "../_lib/dobro";
import { CATEGORIAS, CATEGORIA_ORDEM, isCategoria, type Categoria } from "../_lib/categorias";

const quando = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

/** "Conferi no sistema do tribunal", com quem e quando. */
export function ConferidoToggle({ id, value, em, porMim, porNome }: { id: string; value: boolean; em?: string | null; porMim?: boolean; porNome?: string | null }) {
  const [v, setV] = useState(value);
  const [quandoEm, setQuandoEm] = useState<string | null>(em ?? null);
  const [eu, setEu] = useState(!!porMim);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <label className="flex cursor-pointer items-center gap-2 text-small text-ink">
        <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={v} disabled={pending}
          onChange={(e) => {
            const nv = e.target.checked;
            setV(nv); setErr(null);
            start(async () => {
              const r = await marcarConferido(id, nv);
              if (!r.ok) { setV(!nv); setErr(r.error); return; }
              setQuandoEm(r.em); setEu(true);
            });
          }} />
        Conferi no sistema do tribunal
      </label>
      {v && quandoEm && <p className="ml-6 text-caption text-muted">Conferido {eu ? "por você" : porNome ? `por ${porNome}` : ""} em {quando(quandoEm)}.</p>}
      {err && <p role="alert" className="ml-6 text-xs text-danger">{err}</p>}
    </div>
  );
}

/**
 * "Ajustar o prazo" (item 35): dias, contagem e para quem corre (6 opções), com recálculo pelo motor.
 * O rótulo resume a escolha atual.
 */
export function RecalcForm({ id, dias, contagem, emDobro, dobroMotivo, juizado = false, rito }: {
  id: string; dias: number; contagem: "uteis" | "corridos"; emDobro: boolean; dobroMotivo: DobroMotivo | null; juizado?: boolean;
  /** Rito lido na publicação (penal, trabalhista…): muda quem tem prazo em dobro. */
  rito?: Rito;
}) {
  const inicial: DobroMotivo | null = dobroMotivo ?? (emDobro ? null : "comum");
  // Texto livre no campo (dá para apagar e redigitar); o número sai dele
  const [dTxt, setDTxt] = useState(String(dias));
  const d = /^\d{1,3}$/.test(dTxt.trim()) ? Number(dTxt.trim()) : NaN;
  const [c, setC] = useState(contagem);
  const [dobro, setDobro] = useState<DobroMotivo | null>(inicial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const changed = d !== dias || c !== contagem || dobro !== inicial;
  const valido = Number.isInteger(d) && d >= 1 && d <= 365;
  // Mesma regra do servidor (prazos.ts): processo eletrônico do DJEN e exceção dos Juizados
  const regra = dobro ? regraDobro(dobro, { autosEletronicos: true, juizado, rito }) : null;
  const dobra = regra ? regra.emDobro : emDobro;
  const efetivos = valido ? d * (dobra ? 2 : 1) : null;
  return (
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer text-ui text-ink">
        Ajustar o prazo <span className="font-normal text-muted">· {dias} {contagem === "uteis" ? "úteis" : "corridos"} · {dobroResumo(dobroMotivo, emDobro)}</span>
      </summary>
      <div className="mt-3 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="text-sm" htmlFor={`${uid}-dias`}>Dias
            <input id={`${uid}-dias`} type="number" inputMode="numeric" min={1} max={365} className="input mt-1" value={dTxt}
              aria-invalid={!valido || undefined} aria-describedby={!valido ? `${uid}-dias-erro` : undefined} onChange={(e) => setDTxt(e.target.value)} />
            {!valido && <span id={`${uid}-dias-erro`} className="mt-1 block text-xs text-danger">De 1 a 365 dias.</span>}
          </label>
          <label className="text-sm" htmlFor={`${uid}-cont`}>Contagem
            <select id={`${uid}-cont`} className="input mt-1" value={c} onChange={(e) => setC(e.target.value as "uteis" | "corridos")}>
              <option value="uteis">Dias úteis</option><option value="corridos">Dias corridos (penal)</option>
            </select>
          </label>
        </div>
        <fieldset>
          <legend className="text-ui text-ink">Para quem o prazo corre?</legend>
          {dobro === null && <p className="hint">Marcado em dobro pela leitura automática, sem dizer para quem. Escolha uma opção.</p>}
          <div className="mt-1.5 space-y-1.5">
            {DOBRO_ORDEM.map((k) => (
              <label key={k} className="flex cursor-pointer items-start gap-2 text-sm">
                <input type="radio" name={`${uid}-dobro`} value={k} className="mt-0.5 size-4 accent-[var(--color-brand)]" checked={dobro === k}
                  onChange={() => setDobro(k)} />
                <span>
                  {DOBRO[k].label}{DOBRO[k].dobra && <span className="text-muted"> · em dobro</span>}
                  {dobro === k && DOBRO[k].aviso && <span className="block text-xs text-ink-2">{DOBRO[k].aviso}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {efetivos != null && (
          <p className="text-small text-ink-2" aria-live="polite">
            Conta com <strong>{efetivos} dias {c === "uteis" ? "úteis" : "corridos"}</strong>{dobra ? " (em dobro)" : ""}.
            {regra && !regra.emDobro && regra.aviso && <span className="mt-1 block">{regra.aviso}</span>}
          </p>
        )}
        <button type="button" className="btn-ghost w-full" disabled={!changed || !valido || pending}
          onClick={() => start(async () => {
            setMsg(null);
            const r = await recalcularPrazo(id, { dias: d, contagem: c, dobro });
            setMsg(r.ok ? { ok: true, text: `Recalculado. Nova data fatal: ${r.dataFim.split("-").reverse().join("/")}.` } : { ok: false, text: r.error });
          })}>
          {pending ? "Recalculando…" : "Recalcular"}
        </button>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</p>}
        <p className="text-caption text-muted">A nova data vale também na Agenda e no Board.</p>
      </div>
    </details>
  );
}

export function ManualDeadlineForm({ publicationId, podeConfirmar = true }: { publicationId: string; podeConfirmar?: boolean }) {
  const [date, setDate] = useState("");
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  return (
    <form className="mt-3 space-y-2" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await setManualDeadline(publicationId, date, title);
        setMsg(r.ok
          ? { ok: true, text: podeConfirmar
            ? "Prazo lançado como a confirmar. Confira a data e use \"Confirmar prazo\" no quadro do prazo."
            : "Prazo lançado. Aguardando confirmação de quem tem permissão para confirmar prazos; os sócios foram avisados." }
          : { ok: false, text: r.error });
      });
    }}>
      <label className="label text-xs" htmlFor={`${uid}-t`}>O que fazer</label>
      <input id={`${uid}-t`} className="input" required placeholder="Ex.: Réplica" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
      <label className="label text-xs" htmlFor={`${uid}-d`}>Data fatal</label>
      <input id={`${uid}-d`} className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      <button className="btn-ghost w-full" disabled={pending}>{pending ? "Criando…" : "Criar prazo"}</button>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-ink-2" : "text-danger"}`}>{msg.text}</p>}
      {!podeConfirmar && <p className="text-xs text-muted">Sua função não confirma prazos: ele fica aguardando confirmação de quem tem essa permissão.</p>}
    </form>
  );
}

/** Número do processo com botão de copiar. */
export function CopiarNumero({ numero }: { numero: string }) {
  const [ok, setOk] = useState(false);
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-data text-ink">{numero}</span>
      <button type="button" className="rounded-md p-1 text-muted hover:bg-sunken hover:text-ink" aria-label={ok ? "Número copiado" : "Copiar número do processo"}
        onClick={async () => {
          try { await navigator.clipboard.writeText(numero); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* sem permissão: ignora */ }
        }}>
        {ok ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      </button>
      {ok && <span role="status" className="sr-only">Número copiado.</span>}
    </span>
  );
}

/** Categoria da publicação, editável (item 38). */
export function CategoriaSelect({ id, valor }: { id: string; valor: string | null }) {
  const [v, setV] = useState<Categoria | "">(isCategoria(valor) ? valor : "");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const cat = v ? CATEGORIAS[v] : null;
  return (
    <span className="inline-flex items-center gap-1">
      <label htmlFor={uid} className="sr-only">Categoria da publicação</label>
      {/* Seta + altura de alvo de toque: sem elas o seletor parece só uma etiqueta. */}
      <span className="relative inline-flex">
        <select id={uid} value={v} disabled={pending}
          className={`badge min-h-8 cursor-pointer appearance-none pr-6 pointer-coarse:min-h-10 disabled:cursor-wait ${cat ? cat.cls : "border-dashed border-line text-muted"}`}
          title={cat?.desc ?? "Escolha a categoria"}
          onChange={(e) => {
            const nv = e.target.value;
            const prev = v;
            const novo: Categoria | null = isCategoria(nv) ? nv : null;
            setV(novo ?? ""); setErr(null);
            start(async () => { const r = await definirCategoria(id, novo); if (!r.ok) { setV(prev); setErr(r.error); } });
          }}>
          <option value="">Sem categoria</option>
          {CATEGORIA_ORDEM.map((c) => <option key={c} value={c}>{CATEGORIAS[c].label}</option>)}
        </select>
        <ChevronDown size={14} aria-hidden className={`pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 ${cat?.cls.split(" ").find((k) => k.startsWith("text-")) ?? "text-muted"}`} />
      </span>
      {err && <span role="alert" className="text-xs text-danger">{err}</span>}
    </span>
  );
}

/**
 * Segunda conferência no tribunal, por outra pessoa (não quem confirmou o prazo nem quem fez a 1ª conferência).
 * `motivo`: por que esta pessoa não pode marcar (mostrado no lugar do botão). Quem marcou (ou um(a) sócio(a)) pode desfazer.
 */
export function SegundaConferencia({ id, por, porNome, porMim, em, motivo, podeDesfazer }: {
  id: string; por: string | null; porNome: string | null; porMim: boolean; em: string | null; motivo: string | null; podeDesfazer: boolean;
}) {
  const [feita, setFeita] = useState<{ eu: boolean; nome: string | null; em: string | null } | null>(por ? { eu: porMim, nome: porNome, em } : null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const mudar = (v: boolean) => {
    setErr(null);
    start(async () => {
      const r = await marcarSegundaConferencia(id, v);
      if (!r.ok) { setErr(r.error); return; }
      setFeita(v ? { eu: true, nome: null, em: r.em } : null);
    });
  };
  return (
    <div className="rounded-lg border border-line px-3 py-2 text-small">
      {feita ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <ShieldCheck size={14} aria-hidden className="text-brand-700" />
          <span>Segunda conferência {feita.eu ? "por você" : feita.nome ? `por ${feita.nome}` : ""}{feita.em ? ` em ${quando(feita.em)}` : ""}.</span>
          {(feita.eu || podeDesfazer) && <button type="button" className="btn-link text-xs" disabled={pending} onClick={() => mudar(false)}>{pending ? "Desfazendo…" : "Desfazer"}</button>}
        </p>
      ) : motivo ? (
        <p className="text-small text-muted"><span className="font-semibold text-ink-2">Segunda conferência:</span> {motivo}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending} onClick={() => mudar(true)}>
            <ShieldCheck size={14} aria-hidden />{pending ? "Salvando…" : "Conferi também no tribunal"}
          </button>
          <span className="text-caption text-muted">Segunda conferência, por outra pessoa.</span>
        </div>
      )}
      {err && <p role="alert" className="mt-1 text-xs text-danger">{err}</p>}
    </div>
  );
}

/** Copia a referência da publicação (tribunal, órgão, processo, tipo, data, nº da comunicação, certidão). */
export function CopiarCitacao({ texto }: { texto: string }) {
  const [ok, setOk] = useState<boolean | null>(null);
  return (
    <>
      <button type="button" className="btn-ghost" title="Copia tribunal, órgão, processo, tipo, data, nº da comunicação e link da certidão"
        onClick={async () => {
          try { await navigator.clipboard.writeText(texto); setOk(true); } catch { setOk(false); }
          setTimeout(() => setOk(null), 2000);
        }}>
        {ok ? <Check size={15} aria-hidden /> : <Quote size={15} aria-hidden />}{ok ? "Citação copiada" : "Copiar citação"}
      </button>
      <span role="status" className="sr-only">{ok ? "Citação copiada." : ok === false ? "Não foi possível copiar. Selecione o texto manualmente." : ""}</span>
      {ok === false && <span className="text-xs text-danger">Seu navegador bloqueou a cópia.</span>}
    </>
  );
}
