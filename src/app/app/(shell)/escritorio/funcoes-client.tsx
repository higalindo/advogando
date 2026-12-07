"use client";
import { useId, useRef, useState, useTransition, type RefObject } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Check, Eye, ListChecks, Minus, Plus } from "lucide-react";
import { ADMIN_ONLY_PERMS, OWNER_ONLY_PERMS, type Perm } from "@/lib/permissions";
import { saveFunction, deleteFunction } from "../../_actions/escritorio";
import { iniciarVisualizacao } from "../../_actions/visualizacao";
import { Modal, abrirModal, type FuncaoOpt } from "./equipe-client";
import { Drawer, PermSwitches, TagBadge } from "./acessos-ui";
import { gruposDaTela } from "./catalogo";
import { confirmar } from "@/components/app/confirmar";

type Editavel = FuncaoOpt & { custom: boolean; overridesPreset: boolean; membros: number; padrao: Perm[] | null };

const limpa = (perms: Iterable<Perm>, base: "admin" | "member") =>
  [...perms].filter((p) => !OWNER_ONLY_PERMS.includes(p) && (base === "admin" || !ADMIN_ONLY_PERMS.includes(p)));

/* ---------------- Barra: Comparar funções + Nova função ---------------- */

export function FuncoesToolbar({ funcoes, canEdit }: { funcoes: Editavel[]; canEdit: boolean }) {
  const cmp = useRef<HTMLDialogElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-ghost" onClick={(e) => abrirModal(cmp.current, e.currentTarget)}><ListChecks size={15} aria-hidden /> Comparar funções</button>
      {canEdit && <NovaFuncao modelos={funcoes} />}
      <Drawer dref={cmp} title="Comparação das funções" footer={<button type="button" className="btn-ghost" onClick={() => cmp.current?.close()}>Fechar</button>}>
        <Matriz funcoes={funcoes} />
      </Drawer>
    </div>
  );
}

function Matriz({ funcoes }: { funcoes: Editavel[] }) {
  return (
    <div className="relative -mx-6 overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <caption className="sr-only">Permissões de cada função</caption>
        <thead className="border-b border-line bg-sunken text-left text-caption font-semibold uppercase tracking-[0.06em] text-muted">
          <tr>
            <th scope="col" className="sticky left-0 bg-sunken px-4 py-2.5">Permissão</th>
            {funcoes.map((f) => <th key={f.key} scope="col" className="px-2 py-2.5 text-center">{f.name}</th>)}
          </tr>
        </thead>
        {gruposDaTela().map((g) => (
          <tbody key={g.key} className="divide-y divide-line">
            <tr className="bg-sunken/60"><th scope="rowgroup" colSpan={funcoes.length + 1} className="eyebrow px-4 pb-1.5 pt-4 text-left">{g.label}</th></tr>
            {g.perms.map((p) => (
              <tr key={p.key}>
                <th scope="row" className="sticky left-0 bg-sheet px-4 py-2 text-left font-normal text-ink">
                  {p.label}
                  {p.tags?.length ? <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">{p.tags.map((t) => <TagBadge key={t} t={t} />)}</span> : null}
                </th>
                {funcoes.map((f) => {
                  const has = f.base === "admin" || f.perms.includes(p.key);
                  return (
                    <td key={f.key} className="px-2 py-2 text-center">
                      {has ? <Check size={16} className="inline text-brand" aria-label="Sim" role="img" /> : <Minus size={16} className="inline text-muted" aria-label="Não" role="img" />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="mt-3 px-4 text-small text-muted">Funções de sócio têm todos os acessos. Começar do zero é sempre só do titular.</p>
    </div>
  );
}

/* ---------------- Nova função ---------------- */

function NovaFuncao({ modelos }: { modelos: Editavel[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [k, setK] = useState(0);
  return (
    <>
      <button type="button" className="btn-primary" onClick={(e) => { setK((x) => x + 1); abrirModal(ref.current, e.currentTarget); }}><Plus size={15} aria-hidden /> Nova função</button>
      <NovaFuncaoForm key={k} dref={ref} modelos={modelos} />
    </>
  );
}

function NovaFuncaoForm({ dref, modelos }: { dref: RefObject<HTMLDialogElement | null>; modelos: Editavel[] }) {
  const router = useRouter();
  const uid = useId();
  const bases = modelos.filter((m) => m.base !== "admin");
  const [fromKey, setFromKey] = useState(bases.find((m) => m.key === "secretaria")?.key ?? bases[0]?.key ?? "advogado");
  const modelo = bases.find((m) => m.key === fromKey);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [perms, setPerms] = useState<Set<Perm>>(new Set(modelo?.perms ?? []));
  const [msg, setMsg] = useState<{ text: string; field?: string } | null>(null);
  const [pending, start] = useTransition();
  const criar = () => {
    setMsg(null);
    if (name.trim().length < 2) { setMsg({ text: "Dê um nome à função (mínimo 2 letras).", field: "name" }); return; }
    start(async () => {
      const r = await saveFunction({ key: null, fromKey, name, description: desc, perms: limpa(perms, "member"), novo: true });
      if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg({ text: r.error, field: r.field });
    });
  };
  return (
    <Drawer dref={dref} title="Nova função" footer={<>
      {msg && !msg.field && <p role="alert" className="mr-auto text-sm text-danger">{msg.text}</p>}
      <button type="button" className="btn-ghost" onClick={() => dref.current?.close()}>Cancelar</button>
      <button type="button" className="btn-primary" disabled={pending} onClick={criar}>{pending ? "Criando…" : "Criar função"}</button>
    </>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); criar(); }}>
        <div>
          <label className="label" htmlFor={`${uid}-nome`}>Nome da função <span aria-hidden className="text-danger">*</span></label>
          <input id={`${uid}-nome`} className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={40}
            aria-invalid={msg?.field === "name"} aria-describedby={`${uid}-nome-h${msg?.field === "name" ? ` ${uid}-err` : ""}`} />
          <p id={`${uid}-nome-h`} className="hint">Ex.: Recepção. Até 40 letras.</p>
          {msg?.field === "name" && <p id={`${uid}-err`} role="alert" className="mt-1 text-small text-danger">{msg.text}</p>}
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-desc`}>Para que serve <span className="font-normal text-muted">(opcional)</span></label>
          <textarea id={`${uid}-desc`} className="input min-h-20" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={240} />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-de`}>Começar a partir de</label>
          <select id={`${uid}-de`} className="input" value={fromKey} aria-describedby={`${uid}-de-h`} onChange={(e) => {
            setFromKey(e.target.value);
            const m = bases.find((x) => x.key === e.target.value);
            if (m) setPerms(new Set(m.perms));
          }}>
            {bases.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
          </select>
          <p id={`${uid}-de-h`} className="hint">Os acessos abaixo começam iguais aos desta função. Ajuste o que precisar.</p>
        </div>
      </form>
      <div className="mt-5"><PermSwitches idPrefix={uid} value={perms} onChange={setPerms} base={new Set(modelo?.perms ?? [])} /></div>
    </Drawer>
  );
}

/* ---------------- Cartão: Ver acessos ---------------- */

export function VerAcessos({ f, todas, canEdit, navegar, souSocio }: { f: Editavel; todas: Editavel[]; canEdit: boolean; navegar: boolean; souSocio: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [k, setK] = useState(0);
  return (
    <>
      <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={(e) => { setK((x) => x + 1); abrirModal(ref.current, e.currentTarget); }}>Ver acessos</button>
      <FuncaoDrawer key={k} dref={ref} f={f} todas={todas} canEdit={canEdit && (f.base !== "admin" || souSocio)} navegar={navegar} />
    </>
  );
}

function FuncaoDrawer({ dref, f, todas, canEdit, navegar }: { dref: RefObject<HTMLDialogElement | null>; f: Editavel; todas: Editavel[]; canEdit: boolean; navegar: boolean }) {
  const router = useRouter();
  const uid = useId();
  const delRef = useRef<HTMLDialogElement>(null);
  const socio = f.base === "admin";
  const editavel = canEdit && !socio;
  const [name, setName] = useState(f.name);
  const [desc, setDesc] = useState(f.description);
  const [perms, setPerms] = useState<Set<Perm>>(new Set(f.perms));
  const [moveTo, setMoveTo] = useState("advogado");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const iguais = (a: Set<Perm>, b: Perm[]) => a.size === b.length && b.every((p) => a.has(p));
  const mudou = name.trim() !== f.name || desc.trim() !== f.description.trim() || !iguais(perms, f.perms);

  const salvar = () => start(async () => {
    setMsg(null);
    const r = await saveFunction({ key: f.key, name, description: desc, perms: limpa(perms, f.base) });
    if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg(r.error);
  });
  const restaurar = async () => {
    if (!(await confirmar(`Restaurar o padrão de "${f.name}"? Os ajustes feitos nesta função se perdem.`))) return;
    start(async () => { setMsg(null); const r = await deleteFunction(f.key); if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg(r.error); });
  };
  const verApp = () => start(async () => {
    setMsg(null);
    const r = await iniciarVisualizacao(f.key);
    if (!r.ok) { setMsg(r.error); return; }
    dref.current?.close();
    router.push("/app/hoje");
    router.refresh();
  });

  return (
    <Drawer dref={dref} title={`Função ${f.name}`}
      eyebrow={<>{f.membros} {f.membros === 1 ? "pessoa" : "pessoas"}{f.custom ? " · criada pelo escritório" : f.overridesPreset ? " · padrão ajustado" : " · padrão"}</>}
      footer={<>
        {msg && <p role="alert" className="w-full text-sm text-danger">{msg}</p>}
        {editavel && f.overridesPreset && <button type="button" className="btn-ghost mr-auto" disabled={pending} onClick={restaurar}>Restaurar o padrão</button>}
        {editavel && !f.overridesPreset && f.padrao && <button type="button" className="btn-ghost mr-auto" disabled={pending || iguais(perms, f.padrao)} onClick={() => setPerms(new Set(f.padrao!))}>Restaurar o padrão</button>}
        {canEdit && f.custom && <button type="button" className="btn-ghost text-danger" onClick={(e) => abrirModal(delRef.current, e.currentTarget)}>Excluir função</button>}
        <button type="button" className="btn-ghost" onClick={() => dref.current?.close()}>{editavel ? "Cancelar" : "Fechar"}</button>
        {editavel && <button type="button" className="btn-primary" disabled={pending || !mudou || name.trim().length < 2} onClick={salvar}>{pending ? "Salvando…" : "Salvar função"}</button>}
      </>}>
      {navegar && (
        <button type="button" className="btn-link mb-4 inline-flex items-center gap-1.5" onClick={verApp} disabled={pending}>
          <Eye size={15} aria-hidden /> {pending ? "Abrindo…" : "Ver o app como esta função"}
        </button>
      )}
      {navegar && <p className="-mt-3 mb-4 text-small text-muted">Você navega por 30 minutos vendo só o que esta função vê. Nada é salvo nesse meio-tempo.</p>}
      {editavel ? (
        <div className="mb-5 space-y-3">
          <div>
            <label className="label" htmlFor={`${uid}-n`}>Nome da função</label>
            <input id={`${uid}-n`} className="input" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={60} />
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-d`}>Para que serve</label>
            <textarea id={`${uid}-d`} className="input min-h-16" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={240} />
          </div>
        </div>
      ) : (
        <p className="mb-4 text-sm text-ink-2">{f.description}</p>
      )}
      {socio && <p className="mb-4 rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-ink-2">Sócio(a) tem todos os acessos. Isso não muda.</p>}
      <PermSwitches idPrefix={uid} value={socio ? new Set(gruposDaTela().flatMap((g) => g.perms.map((p) => p.key))) : perms}
        onChange={editavel ? setPerms : undefined} base={socio ? undefined : new Set(f.padrao ?? f.perms)} locked={!editavel} funcaoDeSocio={socio} />

      {canEdit && f.custom && (
        <Modal dref={delRef} title={`Excluir "${f.name}"?`}>
          <form onSubmit={(e) => {
            e.preventDefault(); setMsg(null);
            start(async () => { const r = await deleteFunction(f.key, moveTo); if (r.ok) { delRef.current?.close(); dref.current?.close(); router.refresh(); } else setMsg(r.error); });
          }}>
            <p className="text-sm text-ink-2">{f.membros ? `${f.membros} ${f.membros === 1 ? "pessoa está" : "pessoas estão"} nesta função e passam para:` : "Ninguém está nesta função."}</p>
            {f.membros > 0 && (
              <select className="input mt-2" aria-label="Nova função dessas pessoas" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                {todas.filter((x) => x.key !== f.key && x.base !== "admin").map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
              </select>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => delRef.current?.close()}>Voltar</button>
              <button className="btn bg-danger text-on-danger hover:opacity-90" disabled={pending}>{pending ? "Excluindo…" : "Excluir função"}</button>
            </div>
          </form>
        </Modal>
      )}
    </Drawer>
  );
}

export type { Editavel };
