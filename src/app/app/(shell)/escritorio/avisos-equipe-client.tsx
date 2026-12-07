"use client";
/**
 * Escritório › Preferências: controle de prazos (1.2), aviso de processo parado (4.1)
 * e as preferências pessoais desses dois avisos. Regras em src/lib/controle-avisos.ts.
 */
import { useId, useState, useTransition } from "react";
import { salvarControlePrazos, salvarProcessoParado, salvarPrefsAvisosEquipe } from "../../_actions/controle-avisos";
import {
  DIAS_PARADO, HORAS_CONTROLE, type ControlePrazos, type DiasParado, type PrefsAvisosEquipe, type ProcessoParadoCfg,
} from "@/lib/controle-avisos";

type Msg = { ok: boolean; text: string } | null;
export type MembroControle = { id: string; nome: string; socio: boolean };

function Status({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</span>;
}

function useSalvar() {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const salvar = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, depois?: () => void) => {
    setMsg(null);
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) depois?.();
        setMsg(r.ok ? { ok: true, text: "Salvo." } : { ok: false, text: r.error });
      } catch {
        setMsg({ ok: false, text: "Não foi possível salvar. Confira a conexão e tente de novo." });
      }
    });
  };
  return { msg, pending, salvar, setMsg };
}

const igual = (a: ControlePrazos, b: ControlePrazos) =>
  a.ativo === b.ativo && a.hora === b.hora && JSON.stringify(a.pessoas ? [...a.pessoas].sort() : null) === JSON.stringify(b.pessoas ? [...b.pessoas].sort() : null);

/** Controle de prazos: quem recebe os fatais do dia ainda sem baixa e os vencidos sem baixa. */
export function ControlePrazosForm({ inicial, membros, podeEditar }: { inicial: ControlePrazos; membros: MembroControle[]; podeEditar: boolean }) {
  const [base, setBase] = useState(inicial);
  const [v, setV] = useState(inicial);
  const { msg, pending, salvar } = useSalvar();
  const id = useId();
  const mudou = !igual(v, base);
  const escolhidas = v.pessoas ?? [];
  const socios = membros.filter((m) => m.socio);
  const desabilitado = !podeEditar || pending;

  const alternar = (uid: string, marcado: boolean) =>
    setV({ ...v, pessoas: marcado ? [...new Set([...escolhidas, uid])] : escolhidas.filter((x) => x !== uid) });

  return (
    <form className="mt-3 space-y-4" onSubmit={(e) => {
      e.preventDefault();
      if (!mudou || !podeEditar) return;
      const enviar = v;
      salvar(() => salvarControlePrazos(enviar), () => setBase(enviar));
    }}>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" role="switch" className="mt-0.5 size-4" checked={v.ativo} disabled={desabilitado}
          aria-describedby={`${id}-ativo`} onChange={(e) => setV({ ...v, ativo: e.target.checked })} />
        <span>
          <span className="font-semibold">Avisar quem controla os prazos</span>
          <span id={`${id}-ativo`} className="block text-small font-normal text-muted">
            {v.ativo
              ? "Além do responsável, estas pessoas recebem os prazos fatais do dia que seguem sem baixa e, uma vez, os que venceram sem baixa."
              : "Só o responsável de cada prazo recebe os lembretes."}
          </span>
        </span>
      </label>

      {v.ativo && (
        <>
          <fieldset className="space-y-2">
            <legend className="label">Quem recebe</legend>
            <label className="flex items-start gap-3 text-sm">
              <input type="radio" name={`${id}-quem`} className="mt-0.5 size-4" checked={v.pessoas === null} disabled={desabilitado}
                onChange={() => setV({ ...v, pessoas: null })} />
              <span>
                <span className="font-semibold">Sócios</span>
                <span className="block text-small font-normal text-muted">
                  {socios.length ? socios.map((s) => s.nome).join(", ") : "Ninguém com função de sócio ainda."}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm">
              <input type="radio" name={`${id}-quem`} className="mt-0.5 size-4" checked={v.pessoas !== null} disabled={desabilitado}
                onChange={() => setV({ ...v, pessoas: v.pessoas ?? socios.map((s) => s.id) })} />
              <span className="font-semibold">Pessoas escolhidas</span>
            </label>
            {v.pessoas !== null && (
              <ul className="ml-7 space-y-1.5" aria-label="Pessoas que recebem o controle de prazos">
                {membros.map((m) => (
                  <li key={m.id}>
                    <label className="flex min-h-11 items-center gap-3 text-sm sm:min-h-0">
                      <input type="checkbox" className="size-4" checked={escolhidas.includes(m.id)} disabled={desabilitado}
                        onChange={(e) => alternar(m.id, e.target.checked)} />
                      <span>{m.nome}{m.socio ? <span className="text-muted"> · sócio</span> : null}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint">Quem é responsável pelo prazo já recebe o próprio lembrete e não recebe este aviso de novo.</p>
          </fieldset>

          <div>
            <label className="label" htmlFor={`${id}-hora`}>No dia do vencimento, avisar a partir de</label>
            <select id={`${id}-hora`} className="input w-auto" value={v.hora} disabled={desabilitado} aria-describedby={`${id}-hora-h`}
              onChange={(e) => setV({ ...v, hora: Number(e.target.value) })}>
              {HORAS_CONTROLE.map((h) => <option key={h} value={h}>{h}h</option>)}
            </select>
            <p id={`${id}-hora-h`} className="hint">Horário de Brasília. Os vencidos sem baixa são avisados a partir das 7h do dia seguinte, uma vez só.</p>
          </div>
        </>
      )}

      {podeEditar ? (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={pending || !mudou}>{pending ? "Salvando…" : "Salvar"}</button>
          {mudou && !pending && <button type="button" className="btn-link" onClick={() => setV(base)}>Desfazer</button>}
          <Status msg={msg} />
        </div>
      ) : <p className="text-sm text-muted">Só quem pode alterar as preferências do escritório muda isto.</p>}
    </form>
  );
}

/** Processo parado: limite de dias sem movimentação nem publicação. */
export function ProcessoParadoForm({ inicial, podeEditar }: { inicial: ProcessoParadoCfg; podeEditar: boolean }) {
  const [base, setBase] = useState(inicial);
  const [v, setV] = useState(inicial);
  const { msg, pending, salvar } = useSalvar();
  const id = useId();
  const mudou = v.ativo !== base.ativo || v.dias !== base.dias;
  const desabilitado = !podeEditar || pending;
  return (
    <form className="mt-3 space-y-4" onSubmit={(e) => {
      e.preventDefault();
      if (!mudou || !podeEditar) return;
      const enviar = v;
      salvar(() => salvarProcessoParado(enviar), () => setBase(enviar));
    }}>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" role="switch" className="mt-0.5 size-4" checked={v.ativo} disabled={desabilitado}
          aria-describedby={`${id}-ativo`} onChange={(e) => setV({ ...v, ativo: e.target.checked })} />
        <span>
          <span className="font-semibold">Avisar processo parado</span>
          <span id={`${id}-ativo`} className="block text-small font-normal text-muted">
            {v.ativo
              ? "Toda segunda de manhã, o responsável recebe a lista dos processos dele sem movimentação nem publicação. Sem responsável, vai para os sócios."
              : "Ninguém recebe o aviso semanal de processo parado."}
          </span>
        </span>
      </label>
      {v.ativo && (
        <div>
          <label className="label" htmlFor={`${id}-dias`}>Considerar parado depois de</label>
          <select id={`${id}-dias`} className="input w-auto" value={v.dias} disabled={desabilitado} aria-describedby={`${id}-dias-h`}
            onChange={(e) => setV({ ...v, dias: Number(e.target.value) as DiasParado })}>
            {DIAS_PARADO.map((d) => <option key={d} value={d}>{d} dias</option>)}
          </select>
          <p id={`${id}-dias-h`} className="hint">
            Arquivados e encerrados não entram. O DataJud pode atrasar alguns dias para mostrar um andamento novo.
            Na ficha do processo dá para silenciar o aviso por um tempo (ex.: aguardando julgamento).
          </p>
        </div>
      )}
      {podeEditar ? (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={pending || !mudou}>{pending ? "Salvando…" : "Salvar"}</button>
          {mudou && !pending && <button type="button" className="btn-link" onClick={() => setV(base)}>Desfazer</button>}
          <Status msg={msg} />
        </div>
      ) : <p className="text-sm text-muted">Só quem pode alterar as preferências do escritório muda isto.</p>}
    </form>
  );
}

/** Preferências pessoais: por onde chegam o controle de prazos e o aviso de processo parado. O sino sempre recebe. */
export function PrefsAvisosEquipeForm({ inicial, emailDisponivel }: { inicial: PrefsAvisosEquipe; emailDisponivel: boolean }) {
  const [base, setBase] = useState(inicial);
  const [v, setV] = useState(inicial);
  const { msg, pending, salvar } = useSalvar();
  const id = useId();
  const mudou = (Object.keys(v) as (keyof PrefsAvisosEquipe)[]).some((k) => v[k] !== base[k]);
  const caixa = (k: keyof PrefsAvisosEquipe, rotulo: string) => (
    <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
      <input type="checkbox" className="size-4" checked={v[k]} disabled={pending} onChange={(e) => setV({ ...v, [k]: e.target.checked })} />
      {rotulo}
    </label>
  );
  return (
    <form className="mt-3 space-y-4" onSubmit={(e) => {
      e.preventDefault();
      if (!mudou) return;
      const enviar = v;
      salvar(() => salvarPrefsAvisosEquipe(enviar), () => setBase(enviar));
    }}>
      <fieldset aria-describedby={`${id}-c`}>
        <legend className="text-sm font-semibold">Controle de prazos</legend>
        <p id={`${id}-c`} className="hint">Quando você está no controle de prazos do escritório.</p>
        <div className="mt-1 flex flex-wrap gap-x-5">
          {caixa("aviso_controle_push", "No celular")}
          {caixa("aviso_controle_email", "Por e-mail")}
        </div>
      </fieldset>
      <fieldset aria-describedby={`${id}-p`}>
        <legend className="text-sm font-semibold">Processos parados</legend>
        <p id={`${id}-p`} className="hint">A lista da segunda-feira com os seus processos parados.</p>
        <div className="mt-1 flex flex-wrap gap-x-5">
          {caixa("aviso_parado_push", "No celular")}
          {caixa("aviso_parado_email", "Por e-mail")}
        </div>
      </fieldset>
      <p className="hint">O sino do app mostra os dois avisos sempre.{emailDisponivel ? "" : " O envio por e-mail ainda não está ligado neste sistema."}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending || !mudou}>{pending ? "Salvando…" : "Salvar"}</button>
        {mudou && !pending && <button type="button" className="btn-link" onClick={() => setV(base)}>Desfazer</button>}
        <Status msg={msg} />
      </div>
    </form>
  );
}
