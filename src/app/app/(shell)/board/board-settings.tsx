"use client";
import { useState, useTransition } from "react";
import {
  saveBoardConfig, createLabel, updateLabel, archiveLabel, saveChecklistTemplate, archiveChecklistTemplate,
} from "../../_actions/board";
import {
  ETAPAS_PRAZO, TASK_COLS, ETAPAS_PROCESSO, LABEL_COLORS, LABEL_COLOR_NAME, LABEL_DOT, LABEL_CLASS, ROTULO_MAX,
  ocultaveisPrazo, OCULTAVEIS_TAREFA, OCULTAVEIS_PROCESSO, normalizeConfig,
  type BoardConfig, type Label, type LabelColor, type Template,
} from "./board-config";

type R = { ok: true } | { ok: false; error: string };
type Msg = { ok: boolean; text: string } | null;

function Feedback({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return <p role={msg.ok ? "status" : "alert"} className={`mt-1 text-sm ${msg.ok ? "text-brand-700" : "text-danger"}`}>{msg.text}</p>;
}

/** "Configurar quadro": colunas por aba, regras, etiquetas e modelos de checklist. Cada seção aparece conforme a permissão. */
export function BoardSettings({ config, etiquetas, modelos, podeColunas, podeModelos }: { config: BoardConfig; etiquetas: Label[]; modelos: Template[]; podeColunas: boolean; podeModelos: boolean }) {
  return (
    <div className="space-y-8">
      {podeColunas && <ConfigForm config={config} />}
      {podeModelos && <Etiquetas etiquetas={etiquetas} />}
      {podeModelos && <Modelos modelos={modelos} />}
    </div>
  );
}

/* ---------- Colunas e regras ---------- */

type Secao = "prazos" | "tarefas" | "processos";

function ConfigForm({ config }: { config: BoardConfig }) {
  const [c, setC] = useState<BoardConfig>(config);
  const [base, setBase] = useState(JSON.stringify(config));
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(c) !== base;

  const setRotulo = (s: Secao, k: string, v: string) =>
    setC((o) => ({ ...o, [s]: { ...o[s], rotulos: { ...o[s].rotulos, [k]: v } } }) as BoardConfig);
  const setOculta = (s: Secao, k: string, oculta: boolean) =>
    setC((o) => {
      const atual = o[s].ocultas as string[];
      const prox = oculta ? [...new Set([...atual, k])] : atual.filter((x) => x !== k);
      return { ...o, [s]: { ...o[s], ocultas: prox } } as BoardConfig;
    });

  const secoes: { s: Secao; titulo: string; cols: { key: string; label: string }[]; ocultaveis: string[] }[] = [
    { s: "prazos", titulo: "Prazos", cols: ETAPAS_PRAZO, ocultaveis: ocultaveisPrazo(c.exigirConferencia) },
    { s: "tarefas", titulo: "Tarefas", cols: TASK_COLS, ocultaveis: OCULTAVEIS_TAREFA },
    { s: "processos", titulo: "Processos", cols: ETAPAS_PROCESSO, ocultaveis: OCULTAVEIS_PROCESSO },
  ];

  const efeitos: string[] = [];
  efeitos.push(c.exigirConferencia
    ? `Prazo só vira cumprido depois de conferido por outra pessoa${c.sociosDispensam ? " (sócios podem dispensar)" : ", inclusive para sócios"}.`
    : "Sem conferência obrigatória: só sócios marcam prazo como cumprido.");
  efeitos.push(`Itens concluídos ficam ${c.diasNoQuadro} ${c.diasNoQuadro === 1 ? "dia" : "dias"} no quadro.`);
  if (c.limiteAndamento > 0) efeitos.push(`Aviso quando "em andamento" passar de ${c.limiteAndamento}.`);

  return (
    <form aria-labelledby="cfg-cols" data-dirty={dirty ? "true" : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await saveBoardConfig(c);
          if (r.ok) { const n = normalizeConfig(c); setC(n); setBase(JSON.stringify(n)); setMsg({ ok: true, text: "Configuração salva." }); }
          else setMsg({ ok: false, text: r.error });
        });
      }}>
      <h3 id="cfg-cols" className="eyebrow mb-3">Colunas</h3>
      <div className="space-y-5">
        {secoes.map(({ s, titulo, cols, ocultaveis }) => (
          <fieldset key={s}>
            <legend className="mb-2 text-sm font-semibold text-ink">{titulo}</legend>
            <ul className="space-y-2">
              {cols.map((col) => {
                const podeOcultar = ocultaveis.includes(col.key);
                const oculta = (c[s].ocultas as string[]).includes(col.key);
                const id = `cfg-${s}-${col.key}`;
                return (
                  <li key={col.key} className="flex items-center gap-2">
                    <label htmlFor={id} className="sr-only">Nome da coluna {col.label}</label>
                    <input id={id} className={`input py-2 ${oculta ? "opacity-50" : ""}`} maxLength={ROTULO_MAX} placeholder={col.label}
                      value={(c[s].rotulos as Record<string, string | undefined>)[col.key] ?? ""} onChange={(e) => setRotulo(s, col.key, e.target.value)} />
                    {podeOcultar ? (
                      <label className="inline-flex shrink-0 items-center gap-1.5 text-sm">
                        <input type="checkbox" checked={!oculta} onChange={(e) => setOculta(s, col.key, !e.target.checked)} /> Mostrar
                      </label>
                    ) : <span className="w-[74px] shrink-0 text-xs text-muted">fixa</span>}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>
      <p className="hint mt-2">Deixe em branco para usar o nome padrão. Coluna oculta com itens continua aparecendo até ser esvaziada.</p>

      <h3 className="eyebrow mb-3 mt-6">Regras</h3>
      <div className="space-y-3 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={c.exigirConferencia} onChange={(e) => setC({ ...c, exigirConferencia: e.target.checked })} />
          <span><strong>Conferência por outra pessoa</strong> antes de marcar prazo como cumprido</span>
        </label>
        <label className={`flex items-start gap-2 ${c.exigirConferencia ? "" : "opacity-50"}`}>
          <input type="checkbox" className="mt-1" disabled={!c.exigirConferencia} checked={c.sociosDispensam} onChange={(e) => setC({ ...c, sociosDispensam: e.target.checked })} />
          <span>Sócios podem concluir sem conferência (exceção)</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="cfg-dias" className="label">Dias no quadro depois de concluído</label>
            <input id="cfg-dias" type="number" min={1} max={30} className="input" value={c.diasNoQuadro}
              onChange={(e) => setC({ ...c, diasNoQuadro: Math.trunc(Number(e.target.value)) || 0 })} aria-describedby="cfg-dias-h" />
            <p id="cfg-dias-h" className="hint">De 1 a 30, contados da conclusão.</p>
          </div>
          <div>
            <label htmlFor="cfg-wip" className="label">Limite “em andamento”</label>
            <input id="cfg-wip" type="number" min={0} max={50} className="input" value={c.limiteAndamento}
              onChange={(e) => setC({ ...c, limiteAndamento: Math.trunc(Number(e.target.value)) || 0 })} aria-describedby="cfg-wip-h" />
            <p id="cfg-wip-h" className="hint">0 = sem limite. Só avisa, não impede.</p>
          </div>
        </div>
      </div>

      <div className="mt-4 rounded-xl bg-sunken p-3 text-sm">
        <p className="font-semibold">O que muda</p>
        <ul className="mt-1 list-disc pl-5 text-ink-2">{efeitos.map((t) => <li key={t}>{t}</li>)}</ul>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button className="btn-primary" disabled={!dirty || pending}>{pending ? "Salvando…" : "Salvar configuração"}</button>
        {dirty && !pending && <button type="button" className="btn-link" onClick={() => { setC(JSON.parse(base) as BoardConfig); setMsg(null); }}>Desfazer</button>}
      </div>
      <Feedback msg={msg} />
    </form>
  );
}

/* ---------- Etiquetas ---------- */

function CorSelect({ id, value, onChange }: { id: string; value: LabelColor; onChange: (c: LabelColor) => void }) {
  return (
    <>
      <label htmlFor={id} className="sr-only">Cor</label>
      <select id={id} className="input w-auto py-2" value={value} onChange={(e) => onChange(e.target.value as LabelColor)}>
        {LABEL_COLORS.map((k) => <option key={k} value={k}>{LABEL_COLOR_NAME[k]}</option>)}
      </select>
    </>
  );
}

function Etiquetas({ etiquetas }: { etiquetas: Label[] }) {
  const [nome, setNome] = useState("");
  const [cor, setCor] = useState<LabelColor>("blue");
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const ativas = etiquetas.filter((l) => !l.archived);
  const aposentadas = etiquetas.filter((l) => l.archived);
  return (
    <section aria-labelledby="cfg-etq">
      <h3 id="cfg-etq" className="eyebrow mb-3">Etiquetas</h3>
      {ativas.length === 0 && <p className="hint mb-2">Nenhuma etiqueta. Crie aqui ou ao lançar uma tarefa.</p>}
      <ul className="space-y-2">
        {ativas.map((l) => <EtiquetaLinha key={l.id} l={l} />)}
      </ul>
      <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await createLabel(nome, cor);
          if (r.ok) { setNome(""); setMsg({ ok: true, text: "Etiqueta criada." }); } else setMsg({ ok: false, text: r.error });
        });
      }}>
        <label htmlFor="etq-nova" className="sr-only">Nova etiqueta</label>
        <input id="etq-nova" className="input w-auto flex-1 py-2" maxLength={30} placeholder="Nova etiqueta" value={nome} onChange={(e) => setNome(e.target.value)} />
        <CorSelect id="etq-nova-cor" value={cor} onChange={setCor} />
        <button className="btn-ghost" disabled={!nome.trim() || pending}>Criar</button>
      </form>
      <Feedback msg={msg} />
      {aposentadas.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-muted">Aposentadas ({aposentadas.length})</summary>
          <ul className="mt-2 space-y-2">{aposentadas.map((l) => <EtiquetaLinha key={l.id} l={l} />)}</ul>
        </details>
      )}
    </section>
  );
}

function EtiquetaLinha({ l }: { l: Label }) {
  const [nome, setNome] = useState(l.name);
  const [cor, setCor] = useState<LabelColor>(l.color);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<R>, ok: string) => { setMsg(null); start(async () => { const r = await fn(); setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error }); }); };
  const mudou = nome.trim() !== l.name || cor !== l.color;
  return (
    <li>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`size-3 shrink-0 rounded-full ${LABEL_DOT[cor]}`} aria-hidden />
        <label htmlFor={`etq-${l.id}`} className="sr-only">Nome da etiqueta</label>
        <input id={`etq-${l.id}`} className="input w-auto flex-1 py-2" maxLength={30} value={nome} onChange={(e) => setNome(e.target.value)} disabled={l.archived} />
        {!l.archived && <CorSelect id={`etq-cor-${l.id}`} value={cor} onChange={setCor} />}
        {!l.archived && mudou && <button type="button" className="btn-ghost px-3 py-2" disabled={pending} onClick={() => run(() => updateLabel(l.id, nome, cor), "Salva.")}>Salvar</button>}
        <button type="button" className="btn-link text-small" disabled={pending}
          onClick={() => run(() => archiveLabel(l.id, !l.archived), l.archived ? "Reativada." : "Aposentada.")}>
          {l.archived ? "Reativar" : "Aposentar"}
        </button>
        <span className={`badge ${LABEL_CLASS[cor]}`} aria-hidden>{nome || "—"}</span>
      </div>
      <Feedback msg={msg} />
    </li>
  );
}

/* ---------- Modelos de checklist ---------- */

function Modelos({ modelos }: { modelos: Template[] }) {
  const ativos = modelos.filter((m) => !m.archived);
  const aposentados = modelos.filter((m) => m.archived);
  return (
    <section aria-labelledby="cfg-mod">
      <h3 id="cfg-mod" className="eyebrow mb-1">Modelos de checklist</h3>
      <p className="hint mb-3">Passos prontos para tarefas que se repetem. As palavras-chave sugerem o modelo quando aparecem no título da tarefa.</p>
      <ul className="space-y-3">{ativos.map((m) => <ModeloForm key={m.id} m={m} />)}</ul>
      <details className="mt-3 rounded-xl border border-line">
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Novo modelo</summary>
        <div className="border-t border-line p-3"><ModeloForm m={null} /></div>
      </details>
      {aposentados.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-muted">Aposentados ({aposentados.length})</summary>
          <ul className="mt-2 space-y-3">{aposentados.map((m) => <ModeloForm key={m.id} m={m} />)}</ul>
        </details>
      )}
    </section>
  );
}

function ModeloForm({ m }: { m: Template | null }) {
  const [nome, setNome] = useState(m?.name ?? "");
  const [passos, setPassos] = useState((m?.steps ?? []).join("\n"));
  const [chaves, setChaves] = useState((m?.keywords ?? []).join(", "));
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const pre = m ? `mod-${m.id}` : "mod-novo";
  const Wrapper = m ? "li" : "div";
  return (
    <Wrapper className={m ? "card p-3" : ""}>
      <form className="space-y-2" onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await saveChecklistTemplate({
            id: m?.id ?? null, name: nome,
            steps: passos.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
            keywords: chaves.split(",").map((s) => s.trim()).filter(Boolean),
          });
          if (r.ok) { setMsg({ ok: true, text: m ? "Modelo salvo." : "Modelo criado." }); if (!m) { setNome(""); setPassos(""); setChaves(""); } }
          else setMsg({ ok: false, text: r.error });
        });
      }}>
        <fieldset disabled={!!m?.archived} className="space-y-2">
          <div>
            <label htmlFor={`${pre}-n`} className="label">Nome</label>
            <input id={`${pre}-n`} className="input py-2" maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Contestação" />
          </div>
          <div>
            <label htmlFor={`${pre}-p`} className="label">Passos (um por linha)</label>
            <textarea id={`${pre}-p`} className="input" rows={4} value={passos} onChange={(e) => setPassos(e.target.value)} />
          </div>
          <div>
            <label htmlFor={`${pre}-k`} className="label">Palavras que sugerem o modelo</label>
            <input id={`${pre}-k`} className="input py-2" value={chaves} onChange={(e) => setChaves(e.target.value)} placeholder="Ex.: contestação, defesa" aria-describedby={`${pre}-kh`} />
            <p id={`${pre}-kh`} className="hint">Separadas por vírgula. Até 10.</p>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          {!m?.archived && <button className="btn-ghost" disabled={pending || !nome.trim() || !passos.trim()}>{m ? "Salvar" : "Criar modelo"}</button>}
          {m && (
            <button type="button" className="btn-link text-small" disabled={pending}
              onClick={() => { setMsg(null); start(async () => { const r = await archiveChecklistTemplate(m.id, !m.archived); setMsg(r.ok ? { ok: true, text: m.archived ? "Reativado." : "Aposentado." } : { ok: false, text: r.error }); }); }}>
              {m.archived ? "Reativar" : "Aposentar"}
            </button>
          )}
        </div>
        <Feedback msg={msg} />
      </form>
    </Wrapper>
  );
}
