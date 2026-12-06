"use client";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, X } from "lucide-react";
import { PERM_GROUPS, PERM_TAG_LABEL, ADMIN_ONLY_PERMS, OWNER_ONLY_PERMS, type Perm } from "@/lib/permissions";
import { saveFunction, deleteFunction } from "../../_actions/escritorio";
import { iniciarVisualizacao } from "../../_actions/visualizacao";
import { Modal, abrirModal, type FuncaoOpt } from "./equipe-client";

type Editavel = FuncaoOpt & { custom: boolean; overridesPreset: boolean; membros: number };

function PermChecklist({ value, onChange, base }: { value: Set<Perm>; onChange: (s: Set<Perm>) => void; base: "admin" | "member" }) {
  return (
    <div className="space-y-4">
      {PERM_GROUPS.map((g) => (
        <fieldset key={g.key}>
          <legend className="eyebrow mb-1">{g.label}</legend>
          <ul className="grid gap-1 sm:grid-cols-2">
            {g.perms.filter((p) => !OWNER_ONLY_PERMS.includes(p.key)).map((p) => {
              const off = base !== "admin" && ADMIN_ONLY_PERMS.includes(p.key);
              return (
                <li key={p.key}>
                  <label className={`flex items-start gap-2 rounded-lg px-2 py-1.5 text-sm ${off ? "opacity-50" : "hover:bg-sunken"}`}>
                    <input type="checkbox" className="mt-0.5 size-4" checked={value.has(p.key)} disabled={off}
                      onChange={(e) => { const s = new Set(value); if (e.target.checked) s.add(p.key); else s.delete(p.key); onChange(s); }} />
                    <span>
                      {p.label}
                      {p.tags?.map((t) => <span key={t} className={`badge ml-1.5 ${t === "irreversivel" ? "border-danger/30 text-danger" : "border-line text-muted"}`}>{PERM_TAG_LABEL[t]}</span>)}
                      {off && <span className="block text-small font-normal text-muted">Só para funções de sócio.</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}

function Editor({ inicial, modelos, onDone }: { inicial: Editavel | null; modelos: Editavel[]; onDone: () => void }) {
  const router = useRouter();
  // um Editor por cartão de função fica no DOM (dentro do <dialog>): ids precisam ser únicos
  const uid = useId();
  const idModelo = `${uid}-modelo`, idNome = `${uid}-nome`, idDesc = `${uid}-desc`, idErr = `${uid}-err`;
  const [fromKey, setFromKey] = useState(inicial ? inicial.key : "advogado");
  const modelo = inicial ?? modelos.find((m) => m.key === fromKey) ?? modelos[0];
  const [name, setName] = useState(inicial?.name ?? "");
  const [desc, setDesc] = useState(inicial?.description ?? modelo?.description ?? "");
  const [perms, setPerms] = useState<Set<Perm>>(new Set(modelo?.perms ?? []));
  const [msg, setMsg] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form onSubmit={(e) => {
      e.preventDefault(); setMsg(null);
      start(async () => {
        const r = await saveFunction({ key: inicial?.key ?? null, fromKey: inicial ? null : fromKey, name, description: desc, perms: [...perms] });
        if (r.ok) { onDone(); router.refresh(); } else setMsg({ text: r.error, field: r.field });
      });
    }}>
      {!inicial && (
        <div className="mb-3">
          <label className="label" htmlFor={idModelo}>A partir do modelo</label>
          <select id={idModelo} className="input" value={fromKey} onChange={(e) => {
            setFromKey(e.target.value);
            const m = modelos.find((x) => x.key === e.target.value);
            if (m) { setPerms(new Set(m.perms)); setDesc(m.description); }
          }}>
            {modelos.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
          </select>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={idNome}>Nome da função</label>
          <input id={idNome} className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={60}
            aria-invalid={msg?.field === "name"} aria-describedby={msg ? idErr : undefined} placeholder="Ex.: Controladoria" />
        </div>
        <div>
          <label className="label" htmlFor={idDesc}>Descrição</label>
          <input id={idDesc} className="input" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={240} />
        </div>
      </div>
      <p className="mt-2 text-small text-muted">{modelo?.base === "admin" ? "Função de sócio: gerencia o escritório." : "Função de equipe: não gerencia equipe, funções nem plano."}</p>
      <div className="mt-4"><PermChecklist value={perms} onChange={setPerms} base={modelo?.base ?? "member"} /></div>
      <div className="sticky bottom-0 mt-4 flex items-center justify-end gap-2 bg-sheet py-2">
        {msg && <p id={idErr} role="alert" className="text-sm text-danger">{msg.text}</p>}
        <span className="text-small tabular text-muted">{perms.size} permissão(ões)</span>
        <button className="btn-primary" disabled={pending || name.trim().length < 2}>{pending ? "Salvando…" : "Salvar função"}</button>
      </div>
    </form>
  );
}

export function NewFunctionButton({ modelos }: { modelos: Editavel[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [k, setK] = useState(0);
  return (
    <>
      <button type="button" className="btn-primary" onClick={(e) => { setK((x) => x + 1); abrirModal(ref.current, e.currentTarget); }}><Plus size={15} aria-hidden /> Nova função</button>
      <Modal dref={ref} title="Nova função" wide>
        <Editor key={k} inicial={null} modelos={modelos} onDone={() => ref.current?.close()} />
      </Modal>
    </>
  );
}

export function FunctionActions({ f, todas }: { f: Editavel; todas: Editavel[] }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const delRef = useRef<HTMLDialogElement>(null);
  const [k, setK] = useState(0);
  const [moveTo, setMoveTo] = useState("advogado");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap gap-1">
      <button type="button" className="btn-ghost px-2.5 py-1 text-small" onClick={(e) => { setK((x) => x + 1); abrirModal(ref.current, e.currentTarget); }}>Editar</button>
      {f.overridesPreset && (
        <button type="button" className="btn-ghost px-2.5 py-1 text-small" disabled={pending}
          onClick={() => { if (!window.confirm(`Restaurar o padrão de "${f.name}"? Os ajustes feitos nesta função se perdem.`)) return; setErr(null); start(async () => { const r = await deleteFunction(f.key); if (r.ok) router.refresh(); else setErr(r.error); }); }}>
          Restaurar o padrão
        </button>
      )}
      {f.custom && <button type="button" className="btn-ghost px-2.5 py-1 text-small text-danger" onClick={(e) => { setErr(null); abrirModal(delRef.current, e.currentTarget); }}>Excluir</button>}
      {err && <span role="alert" className="w-full text-small text-danger">{err}</span>}
      <Modal dref={ref} title={`Editar "${f.name}"`} wide>
        <Editor key={k} inicial={f} modelos={todas} onDone={() => ref.current?.close()} />
      </Modal>
      {f.custom && (
        <Modal dref={delRef} title={`Excluir "${f.name}"?`}>
          <form onSubmit={(e) => {
            e.preventDefault(); setErr(null);
            start(async () => { const r = await deleteFunction(f.key, moveTo); if (r.ok) { delRef.current?.close(); router.refresh(); } else setErr(r.error); });
          }}>
            <p className="text-sm text-ink-2">{f.membros ? `${f.membros} pessoa(s) estão nesta função e passam para:` : "Ninguém está nesta função."}</p>
            {f.membros > 0 && (
              <select className="input mt-2" aria-label="Nova função dessas pessoas" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                {todas.filter((x) => x.key !== f.key && x.base !== "admin").map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
              </select>
            )}
            {err && <p role="alert" className="mt-2 text-sm text-danger">{err}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => delRef.current?.close()}>Voltar</button>
              <button className="btn bg-danger text-on-danger hover:opacity-90" disabled={pending}>{pending ? "Excluindo…" : "Excluir função"}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/**
 * "Ver como esta função": o que uma pessoa com esta função consegue e não consegue fazer, por área,
 * antes de convidar alguém ou mudar a função de uma pessoa.
 */
export function FunctionPreview({ f, navegar = false }: { f: Editavel; navegar?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const has = new Set<Perm>(f.perms);
  const abrirApp = () => start(async () => {
    setErro(null);
    const r = await iniciarVisualizacao(f.key);
    if (!r.ok) { setErro(r.error); return; }
    ref.current?.close();
    router.push("/app/hoje");
    router.refresh();
  });
  const grupos = PERM_GROUPS.map((g) => {
    const ps = g.perms.filter((p) => !OWNER_ONLY_PERMS.includes(p.key) && !(f.base !== "admin" && ADMIN_ONLY_PERMS.includes(p.key) && !has.has(p.key)));
    return { g, sim: ps.filter((p) => has.has(p.key)), nao: ps.filter((p) => !has.has(p.key)) };
  });
  return (
    <>
      <button type="button" className="btn-ghost px-2.5 py-1 text-small" onClick={(e) => abrirModal(ref.current, e.currentTarget)}>Ver como esta função</button>
      <Modal dref={ref} title={`Visualizando como ${f.name}`} wide>
        <p className="rounded-lg border border-info/25 bg-info-50 p-3 text-sm text-info">
          É o que uma pessoa com a função {f.name} pode fazer. Ajustes feitos só para uma pessoa (Equipe › Ajustar acessos) podem mudar isto.
        </p>
        <div className="mt-4 space-y-4">
          {grupos.map(({ g, sim, nao }) => (
            <section key={g.key} aria-labelledby={`pv-${f.key}-${g.key}`}>
              <h3 id={`pv-${f.key}-${g.key}`} className="eyebrow mb-1">{g.label}</h3>
              {!sim.length ? (
                <p className="text-sm text-muted">Sem acesso a esta área.</p>
              ) : (
                <ul className="grid gap-1 text-sm sm:grid-cols-2">
                  {sim.map((p) => <li key={p.key} className="flex items-start gap-2"><Check size={15} className="mt-0.5 shrink-0 text-brand" aria-hidden /><span>{p.label}</span></li>)}
                  {nao.map((p) => <li key={p.key} className="flex items-start gap-2 text-muted"><X size={15} className="mt-0.5 shrink-0" aria-hidden /><span><span className="sr-only">Não pode: </span>{p.label}</span></li>)}
                </ul>
              )}
            </section>
          ))}
        </div>
        <p className="mt-4 text-small text-muted">{f.base === "admin" ? "Função de sócio: também gerencia equipe, funções e plano." : "Função de equipe: não gerencia equipe, funções nem plano."} Começar do zero é só do titular.</p>
        {navegar && (
          <div className="mt-4 rounded-lg border border-line p-3 text-sm">
            <p className="font-semibold">Navegar pelo app como {f.name}</p>
            <p className="mt-1 text-small text-muted">Você vê as telas, menus e botões que esta função vê, por 30 minutos. Nada é salvo enquanto isso; uma faixa no rodapé mostra como sair.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-primary px-3 py-1.5 text-small" onClick={abrirApp} disabled={pending}>{pending ? "Abrindo…" : "Abrir o app como esta função"}</button>
              {erro && <span role="alert" className="text-small text-danger">{erro}</span>}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

export type { Editavel };
