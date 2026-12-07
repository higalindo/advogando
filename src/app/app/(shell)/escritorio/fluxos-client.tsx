"use client";
/**
 * Escritório › Fluxos de trabalho: lista de modelos (ligar/desligar, editar, excluir) e o editor.
 * Regras e textos vêm de src/lib/fluxos.ts (puro); gravação em src/app/app/_actions/fluxos.ts.
 */
import { useId, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "@/lib/nav-painel";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Workflow } from "lucide-react";
import {
  TIPOS_ATO, CATEGORIAS_GATILHO, RESPONSAVEIS, ANCORAS, COLUNAS_PASSO, LIMITES, descreverGatilho, rotuloDias, rotuloCurto,
  somarDiasUteis, type ModeloFluxo, type PassoFluxo, type Ancora, type ColunaPasso, type ResponsavelPasso,
} from "@/lib/fluxos";
import { salvarFluxo, ligarFluxo, excluirFluxo, type FluxoInput } from "../../_actions/fluxos";
import { abrirModal, Modal } from "./equipe-client";
import { Switch } from "./acessos-ui";
import { confirmar } from "@/components/app/confirmar";

export type ModeloTela = ModeloFluxo & { sugerido: boolean; resumo?: string; usos: number };
type Pessoa = { id: string; nome: string };
type Coluna = { key: ColunaPasso; label: string };
type Msg = { ok: boolean; text: string } | null;

const Aviso = ({ msg }: { msg: Msg }) => (msg ? <p role={msg.ok ? "status" : "alert"} className={`text-small ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p> : null);
const dm = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");

export function FluxosLista({ modelos, podeEditar, pessoas, colunas, hoje }: {
  modelos: ModeloTela[]; podeEditar: boolean; pessoas: Pessoa[]; colunas: Coluna[]; hoje: string;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [edit, setEdit] = useState<ModeloTela | null>(null);
  const [k, setK] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const [pendente, setPendente] = useState<string | null>(null);
  const [, start] = useTransition();
  const nomePessoa = (id: string | null) => pessoas.find((p) => p.id === id)?.nome ?? "pessoa que saiu da equipe";
  const colLabel = (c: ColunaPasso) => colunas.find((x) => x.key === c)?.label ?? c;
  const chave = (m: ModeloTela) => m.id ?? `s:${m.sugestaoKey}`;

  const abrir = (m: ModeloTela | null) => { setEdit(m); setK((x) => x + 1); setMsg(null); requestAnimationFrame(() => abrirModal(ref.current)); };

  const ligar = (m: ModeloTela, ativo: boolean) => {
    setPendente(chave(m)); setMsg(null);
    start(async () => {
      const r = await ligarFluxo({ id: m.id, sugestaoKey: m.id ? null : m.sugestaoKey }, ativo);
      setPendente(null);
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      setMsg({ ok: true, text: ativo ? `Fluxo "${m.nome}" ligado. Vale para os próximos prazos confirmados.` : `Fluxo "${m.nome}" desligado.` });
      router.refresh();
    });
  };
  const excluir = async (m: ModeloTela) => {
    if (!m.id || !(await confirmar(`Excluir o fluxo "${m.nome}"? As tarefas que ele já criou continuam no Board.`))) return;
    setPendente(chave(m)); setMsg(null);
    start(async () => {
      const r = await excluirFluxo(m.id!);
      setPendente(null);
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      setMsg({ ok: true, text: `Fluxo "${m.nome}" excluído.` });
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite" className="min-h-5"><Aviso msg={msg} /></div>
        {podeEditar && <button type="button" className="btn-primary" onClick={() => abrir(null)}><Plus size={15} aria-hidden /> Novo fluxo</button>}
      </div>

      {modelos.length === 0 ? (
        <p className="card p-5 text-sm text-ink-2">Nenhum fluxo ainda.{podeEditar ? " Crie o primeiro em \"Novo fluxo\"." : ""}</p>
      ) : (
        <ul className="space-y-3">
          {modelos.map((m) => {
            const id = chave(m);
            const ocupado = pendente === id;
            return (
              <li key={id} className="card p-4 sm:p-5">
                <div className="flex flex-wrap items-start gap-3">
                  <Workflow size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-heading text-ink">
                      {m.nome}
                      {m.sugerido && <span className="badge ml-2 border-line bg-sunken align-middle text-ink-2">Sugerido</span>}
                    </h3>
                    <p className="text-small text-ink-2">{descreverGatilho(m)} · datas contadas a partir {m.ancora === "meta" ? "da meta interna" : "do vencimento"}</p>
                    {m.resumo && m.sugerido && <p className="mt-1 text-small text-muted">{m.resumo}</p>}
                    {!m.sugerido && m.usos > 0 && <p className="mt-1 text-small text-muted">Já criou tarefas em {m.usos} {m.usos === 1 ? "prazo" : "prazos"}.</p>}
                  </div>
                  <label className="flex min-h-10 items-center gap-2 text-ui">
                    <Switch checked={m.ativo} label={`${m.ativo ? "Desligar" : "Ligar"} o fluxo ${m.nome}`} disabled={!podeEditar || ocupado}
                      onChange={(v) => ligar(m, v)} />
                    <span className={m.ativo ? "text-brand-700" : "text-muted"}>{ocupado ? "Salvando…" : m.ativo ? "Ligado" : "Desligado"}</span>
                  </label>
                </div>
                <ol className="mt-3 divide-y divide-line border-t border-line text-small">
                  {m.passos.map((p, n) => (
                    <li key={n} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                      <span className="mono w-12 shrink-0 text-ink-2" title={rotuloDias(p.dias, m.ancora)}>{rotuloCurto(p.dias)}</span>
                      <span className="min-w-0 flex-1 font-medium text-ink">{p.titulo}{p.prioridade === "alta" && <span className="ml-1.5 text-danger">· alta</span>}</span>
                      <span className="text-muted">
                        {p.responsavel === "pessoa" ? nomePessoa(p.pessoa) : RESPONSAVEIS.find((r) => r.key === p.responsavel)?.label}
                        {" · "}{colLabel(p.coluna)}
                        {p.checklist.length > 0 && ` · checklist com ${p.checklist.length}`}
                      </span>
                    </li>
                  ))}
                </ol>
                {podeEditar && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={() => abrir(m)} disabled={ocupado}>
                      <Pencil size={13} aria-hidden /> {m.sugerido ? "Ajustar antes de ligar" : "Editar"}<span className="sr-only"> o fluxo {m.nome}</span>
                    </button>
                    {m.id && (
                      <button type="button" className="btn-ghost px-3 py-1.5 text-small text-danger" onClick={() => excluir(m)} disabled={ocupado}>
                        <Trash2 size={13} aria-hidden /> Excluir<span className="sr-only"> o fluxo {m.nome}</span>
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {podeEditar && (
        <Modal dref={ref} title={edit ? (edit.sugerido ? `Ajustar "${edit.nome}"` : `Editar "${edit.nome}"`) : "Novo fluxo de trabalho"} wide>
          <Editor key={k} inicial={edit} pessoas={pessoas} colunas={colunas} hoje={hoje}
            onSalvo={(texto) => { ref.current?.close(); setMsg({ ok: true, text: texto }); router.refresh(); }}
            onCancelar={() => ref.current?.close()} />
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Editor ---------------- */

type PassoForm = { titulo: string; dias: string; responsavel: ResponsavelPasso; pessoa: string; coluna: ColunaPasso; checklist: string; alta: boolean };
const passoVazio = (dias = -1): PassoForm => ({ titulo: "", dias: String(dias), responsavel: "prazo", pessoa: "", coluna: "a_fazer", checklist: "", alta: false });
const paraForm = (p: PassoFluxo): PassoForm => ({
  titulo: p.titulo, dias: String(p.dias), responsavel: p.responsavel, pessoa: p.pessoa ?? "", coluna: p.coluna, checklist: p.checklist.join("\n"), alta: p.prioridade === "alta",
});

function Editor({ inicial, pessoas, colunas, hoje, onSalvo, onCancelar }: {
  inicial: ModeloTela | null; pessoas: Pessoa[]; colunas: Coluna[]; hoje: string;
  onSalvo: (texto: string) => void; onCancelar: () => void;
}) {
  const uid = useId();
  const [nome, setNome] = useState(inicial?.nome ?? "");
  const [gatilhoAto, setGatilhoAto] = useState<string>(inicial?.gatilhoAto ?? "contestacao");
  const [gatilhoCategoria, setGatilhoCategoria] = useState<string>(inicial?.gatilhoCategoria ?? "");
  const [ancora, setAncora] = useState<Ancora>(inicial?.ancora ?? "fim");
  const [ativo, setAtivo] = useState<boolean>(inicial ? inicial.ativo : false);
  const [passos, setPassos] = useState<PassoForm[]>(inicial?.passos.length ? inicial.passos.map(paraForm) : [passoVazio(-5), passoVazio(-2), passoVazio(-1)]);
  const [erro, setErro] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();

  // Exemplo de datas: um vencimento daqui a 15 dias úteis (sem feriados; na hora vale o calendário do tribunal)
  const exemplo = useMemo(() => somarDiasUteis(hoje, 15, new Set()), [hoje]);
  const set = (i: number, patch: Partial<PassoForm>) => { setPassos((ps) => ps.map((p, n) => (n === i ? { ...p, ...patch } : p))); setErro(null); };
  const mover = (i: number, d: -1 | 1) => setPassos((ps) => {
    const j = i + d; if (j < 0 || j >= ps.length) return ps;
    const c = [...ps]; [c[i], c[j]] = [c[j], c[i]]; return c;
  });
  const invalido = (f: string) => erro?.field === f;
  const errId = `${uid}-erro`;
  const campo = (f: string) => ({ "aria-invalid": invalido(f) || undefined, "aria-describedby": invalido(f) ? errId : undefined });

  const salvar = (e: FormEvent) => {
    e.preventDefault();
    const input: FluxoInput = {
      id: inicial?.id ?? null, sugestaoKey: inicial?.id ? null : inicial?.sugestaoKey ?? null,
      nome, ativo, gatilhoAto, gatilhoCategoria: gatilhoCategoria || null, ancora,
      passos: passos.map((p) => ({
        titulo: p.titulo, dias: p.dias.trim() === "" ? "" : Number(p.dias.replace(",", ".")), responsavel: p.responsavel,
        pessoa: p.responsavel === "pessoa" ? p.pessoa || null : null, coluna: p.coluna, checklist: p.checklist, prioridade: p.alta ? "alta" : "normal",
      })),
    };
    start(async () => {
      const r = await salvarFluxo(input);
      if (!r.ok) {
        setErro({ text: r.error, field: r.field });
        if (r.field) requestAnimationFrame(() => document.getElementById(`${uid}-${r.field}`)?.focus());
        return;
      }
      onSalvo(ativo ? `Fluxo "${nome.trim()}" salvo e ligado.` : `Fluxo "${nome.trim()}" salvo. Ligue quando quiser que ele crie tarefas.`);
    });
  };

  return (
    <form onSubmit={salvar} className="space-y-5 text-sm" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="label">Nome do fluxo</span>
          <input id={`${uid}-nome`} className="input w-full" value={nome} maxLength={LIMITES.nome[1]} required
            onChange={(e) => { setNome(e.target.value); setErro(null); }} placeholder="Ex.: Contestação" {...campo("nome")} />
        </label>
        <label className="block">
          <span className="label">Quando um prazo deste tipo for confirmado</span>
          <select id={`${uid}-gatilhoAto`} className="input w-full" value={gatilhoAto} onChange={(e) => { setGatilhoAto(e.target.value); setErro(null); }} {...campo("gatilhoAto")}>
            {TIPOS_ATO.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            <option value="qualquer">Qualquer prazo</option>
          </select>
          <span className="hint">{gatilhoAto === "qualquer" ? "Vale para todo prazo confirmado sem um fluxo mais específico." : `Reconhecido pelo título do prazo e pela leitura da publicação (${TIPOS_ATO.find((t) => t.key === gatilhoAto)?.exemplos}).`}</span>
        </label>
        <label className="block">
          <span className="label">Só se a publicação for</span>
          <select id={`${uid}-gatilhoCategoria`} className="input w-full" value={gatilhoCategoria} onChange={(e) => { setGatilhoCategoria(e.target.value); setErro(null); }} {...campo("gatilhoCategoria")}>
            <option value="">Qualquer publicação</option>
            {CATEGORIAS_GATILHO.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <span className="hint">Opcional. Prazo lançado à mão não tem publicação: use &quot;Qualquer publicação&quot;.</span>
        </label>
      </div>

      <fieldset>
        <legend className="label">Contar as datas a partir</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {ANCORAS.map((a) => (
            <label key={a.key} className="flex min-h-9 items-center gap-2">
              <input type="radio" name={`${uid}-ancora`} className="size-4" checked={ancora === a.key} onChange={() => setAncora(a.key)} />
              <span>{a.label}</span>
            </label>
          ))}
        </div>
        <p className="hint">{ANCORAS.find((a) => a.key === ancora)?.dica} Sábados, domingos e feriados do tribunal não contam. Data que já passou vira hoje.</p>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="label">Tarefas criadas no Board</legend>
        {passos.map((p, i) => {
          const dias = Number(p.dias);
          const previa = Number.isInteger(dias) ? somarDiasUteis(exemplo, dias, new Set()) : null;
          return (
            <fieldset key={i} className="rounded-[10px] border border-line bg-sunken/40 p-3 [&>legend+*]:clear-both">
              <legend className="float-left mb-2 w-full text-ui text-ink">Tarefa {i + 1}</legend>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
                <label className="block">
                  <span className="label">O que fazer</span>
                  <input id={`${uid}-passo-${i}-titulo`} className="input w-full" value={p.titulo} maxLength={LIMITES.titulo[1]}
                    placeholder="Ex.: Minutar a contestação" onChange={(e) => set(i, { titulo: e.target.value })} {...campo(`passo-${i}-titulo`)} />
                </label>
                <label className="block">
                  <span className="label">Dias úteis</span>
                  <input id={`${uid}-passo-${i}-dias`} className="input w-full" type="number" inputMode="numeric" min={LIMITES.diasMin} max={LIMITES.diasMax} step={1}
                    value={p.dias} onChange={(e) => set(i, { dias: e.target.value })} aria-describedby={`${uid}-passo-${i}-dias-h`}
                    aria-invalid={invalido(`passo-${i}-dias`) || undefined} />
                </label>
              </div>
              <p id={`${uid}-passo-${i}-dias-h`} className="hint">
                {Number.isInteger(dias) ? `${rotuloCurto(dias)}: ${rotuloDias(dias, ancora).toLowerCase()}.` : "Use um número inteiro: -5 é cinco dias úteis antes; 0 é no dia."}
                {previa && ` Exemplo: ${ancora === "meta" ? "meta" : "vencimento"} em ${dm(exemplo)} → tarefa em ${dm(previa)}.`}
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="label">Responsável</span>
                  <select id={`${uid}-passo-${i}-responsavel`} className="input w-full" value={p.responsavel} onChange={(e) => set(i, { responsavel: e.target.value as ResponsavelPasso })} {...campo(`passo-${i}-responsavel`)}>
                    {RESPONSAVEIS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                  </select>
                </label>
                {p.responsavel === "pessoa" ? (
                  <label className="block">
                    <span className="label">Pessoa</span>
                    <select id={`${uid}-passo-${i}-pessoa`} className="input w-full" value={p.pessoa} onChange={(e) => set(i, { pessoa: e.target.value })} {...campo(`passo-${i}-pessoa`)}>
                      <option value="">Escolha…</option>
                      {pessoas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                    </select>
                  </label>
                ) : <span className="hidden sm:block" aria-hidden />}
                <label className="block">
                  <span className="label">Coluna do Board</span>
                  <select id={`${uid}-passo-${i}-coluna`} className="input w-full" value={p.coluna} onChange={(e) => set(i, { coluna: e.target.value as ColunaPasso })} {...campo(`passo-${i}-coluna`)}>
                    {COLUNAS_PASSO.map((c) => <option key={c} value={c}>{colunas.find((x) => x.key === c)?.label ?? c}</option>)}
                  </select>
                </label>
              </div>
              <label className="mt-3 block">
                <span className="label">Checklist <span className="font-normal text-muted">(um item por linha, opcional)</span></span>
                <textarea id={`${uid}-passo-${i}-checklist`} className="input min-h-20 w-full" value={p.checklist} rows={3}
                  onChange={(e) => set(i, { checklist: e.target.value })} {...campo(`passo-${i}-checklist`)} />
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="mr-auto flex min-h-9 items-center gap-2">
                  <input type="checkbox" className="size-4" checked={p.alta} onChange={(e) => set(i, { alta: e.target.checked })} />
                  <span>Prioridade alta</span>
                </label>
                <button type="button" className="btn-ghost size-9 p-0" onClick={() => mover(i, -1)} disabled={i === 0} aria-label={`Subir a tarefa ${i + 1}`}><ArrowUp size={14} aria-hidden /></button>
                <button type="button" className="btn-ghost size-9 p-0" onClick={() => mover(i, 1)} disabled={i === passos.length - 1} aria-label={`Descer a tarefa ${i + 1}`}><ArrowDown size={14} aria-hidden /></button>
                <button type="button" className="btn-ghost px-3 py-1.5 text-small text-danger" disabled={passos.length <= 1}
                  onClick={() => setPassos((ps) => ps.filter((_, n) => n !== i))}>
                  <Trash2 size={13} aria-hidden /> Tirar<span className="sr-only"> a tarefa {i + 1}</span>
                </button>
              </div>
            </fieldset>
          );
        })}
        {passos.length < LIMITES.passos && (
          <button type="button" className="btn-ghost" onClick={() => setPassos((ps) => [...ps, passoVazio(-1)])}><Plus size={14} aria-hidden /> Incluir tarefa</button>
        )}
      </fieldset>

      <label className="flex min-h-10 items-center gap-3">
        <Switch checked={ativo} onChange={setAtivo} label="Ligar o fluxo ao salvar" describedBy={`${uid}-ativo-h`} />
        <span className="text-ink">Ligado</span>
      </label>
      <p id={`${uid}-ativo-h`} className="hint -mt-3">Ligado, o fluxo cria as tarefas quando alguém confirma um prazo deste tipo. Prazos já confirmados não mudam.</p>

      {erro && <p id={errId} role="alert" className="text-small text-danger">{erro.text}</p>}
      <div className="-mx-6 -mb-6 mt-5 flex flex-wrap items-center justify-end gap-2 rounded-b-[14px] border-t border-line bg-sunken/50 px-6 py-4">
        <button type="button" className="btn-ghost" onClick={onCancelar}>Cancelar</button>
        <button type="submit" className="btn-primary" disabled={pending}>{pending ? "Salvando…" : "Salvar fluxo"}</button>
      </div>
    </form>
  );
}
