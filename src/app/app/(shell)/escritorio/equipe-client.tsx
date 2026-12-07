"use client";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import { useRouter } from "@/lib/nav-painel";
import { MoreHorizontal, Plus, X } from "lucide-react";
import { UFS } from "@/lib/plans";
import { ALL_PERMS, OWNER_ONLY_PERMS, type Perm } from "@/lib/permissions";
import { inviteMember, resendInvite, revokeInvite, changeMemberFunction, setMemberPermissions, setMemberOab, revokeMember } from "../../_actions/escritorio";
import { Drawer, PermSwitches } from "./acessos-ui";
import { confirmar } from "@/components/app/confirmar";

export type FuncaoOpt = { key: string; name: string; description: string; base: "admin" | "member"; perms: Perm[] };

/* ---------------- Utilidades ---------------- */

/**
 * Abre o diálogo com o foco no primeiro campo útil do formulário (não no "Fechar")
 * e, ao fechar (Esc ou botão), devolve o foco a quem abriu.
 */
export function abrirModal(d: HTMLDialogElement | null, volta?: HTMLElement | null) {
  if (!d) return;
  const origem = volta ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  d.showModal();
  // Espera o React desenhar o conteúdo novo (ex.: Editor com key nova) antes de focar.
  requestAnimationFrame(() => {
    const alvo = d.querySelector<HTMLElement>("form input[type=radio]:checked:not(:disabled)")
      ?? d.querySelector<HTMLElement>("form input:not([type=hidden]):not(:disabled), form select:not(:disabled), form textarea:not(:disabled)");
    alvo?.focus();
  });
  d.addEventListener("close", () => { if (origem?.isConnected) origem.focus(); }, { once: true });
}

export function Modal({ dref, title, children, wide }: { dref: RefObject<HTMLDialogElement | null>; title: string; children: ReactNode; wide?: boolean }) {
  const id = useId();
  return (
    <dialog ref={dref} aria-labelledby={id} className={`m-auto max-h-[90dvh] overflow-y-auto rounded-[14px] border border-line bg-sheet p-0 text-ink shadow-overlay backdrop:bg-scrim backdrop:backdrop-blur-[2px] ${wide ? "w-[min(94vw,720px)]" : "w-[min(92vw,460px)]"}`}>
      <div className="p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id={id} className="text-title-3 text-ink">{title}</h2>
          <button type="button" className="-mr-2 -mt-1 grid size-10 shrink-0 place-items-center rounded-lg text-muted transition-quick hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-brand" onClick={() => dref.current?.close()} aria-label="Fechar"><X size={18} strokeWidth={1.5} aria-hidden /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function Msg({ m }: { m: { ok: boolean; text: string } | null }) {
  if (!m) return null;
  return <p role={m.ok ? "status" : "alert"} className={`text-sm ${m.ok ? "text-brand" : "text-danger"}`}>{m.text}</p>;
}

/** Rodapé padrão dos diálogos: Cancelar + ação principal. */
function Rodape({ dref, children }: { dref: RefObject<HTMLDialogElement | null>; children: ReactNode }) {
  return (
    <div className="-mx-6 -mb-6 mt-5 flex flex-wrap items-center justify-end gap-2 rounded-b-[14px] border-t border-line bg-sunken/50 px-6 py-4">
      <button type="button" className="btn-ghost" onClick={() => dref.current?.close()}>Cancelar</button>
      {children}
    </div>
  );
}

/** Texto sobre a entrega do convite. A tela sempre oferece "Copiar link do convite", com ou sem e-mail. */
function textoEntrega(entrega: "enviado" | "falhou" | undefined, novo = false) {
  const base = novo ? "Novo link gerado (o anterior não vale mais)." : "Convite criado. Vale 7 dias.";
  if (entrega === "enviado") return `${base} Avisamos a pessoa; se não chegar em alguns minutos, mande o link abaixo: ela entra com o e-mail convidado e aceita.`;
  return `${base} Mande o link abaixo: a pessoa entra com o e-mail convidado e aceita.`;
}

function CopyLink({ link, intro, alerta }: { link: string; intro: string; alerta?: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg bg-sunken p-3 text-sm">
      {alerta && <p role="alert" className="mb-2 font-medium text-danger">{alerta}</p>}
      <p>{intro}</p>
      <code className="mono mt-2 block break-all text-xs">{link}</code>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn-ghost" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { /* sem permissão */ } }}>
          {copied ? "Copiado!" : "Copiar link do convite"}
        </button>
        <a className="btn-ghost" href={`https://wa.me/?text=${encodeURIComponent(`Convite para a equipe no Advogando: ${link}`)}`} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>
      </div>
    </div>
  );
}

/* ---------------- Convite ---------------- */

/** "+ Convidar pessoa": abre o convite num diálogo. `abrir` vem de ?convidar=1 (ex.: Primeiros passos). */
export function InviteButton({ funcoes, canInviteAdmin, abrir = false }: { funcoes: FuncaoOpt[]; canInviteAdmin: boolean; abrir?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [k, setK] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (abrir && !ref.current?.open) abrirModal(ref.current, btn.current); }, [abrir]);
  return (
    <>
      <button ref={btn} type="button" id="cv-abrir" className="btn-primary" onClick={(e) => { setK((x) => x + 1); abrirModal(ref.current, e.currentTarget); }}>
        <Plus size={15} aria-hidden /> Convidar pessoa
      </button>
      <Modal dref={ref} title="Convidar pessoa">
        <p className="-mt-2 mb-4 font-voice text-[1.0625rem] leading-6">Ela entra com a função que você escolher. Dá para mudar ou revogar depois.</p>
        <InviteForm key={k} funcoes={funcoes} canInviteAdmin={canInviteAdmin} dref={ref} />
      </Modal>
    </>
  );
}

export function InviteForm({ funcoes, canInviteAdmin, dref }: { funcoes: FuncaoOpt[]; canInviteAdmin: boolean; dref: RefObject<HTMLDialogElement | null> }) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const opts = funcoes.filter((f) => canInviteAdmin || f.base !== "admin");
  const [fk, setFk] = useState(opts.find((f) => f.key === "advogado")?.key ?? opts[0]?.key ?? "");
  const [pending, start] = useTransition();
  const [res, setRes] = useState<{ link?: string; entrega?: "enviado" | "falhou"; error?: string; field?: string } | null>(null);
  const atual = opts.find((f) => f.key === fk);
  const err = (f: string) => (res?.field === f ? res.error : null);
  if (res?.link) {
    return (
      <div className="space-y-3">
        <CopyLink link={res.link} intro={textoEntrega(res.entrega)}
          alerta={res.entrega === "falhou" ? "Não conseguimos enviar o e-mail do convite. Copie o link e mande para a pessoa (WhatsApp, e-mail)." : null} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={() => setRes(null)}>Convidar outra pessoa</button>
          <button type="button" className="btn-primary" onClick={() => dref.current?.close()}>Pronto</button>
        </div>
      </div>
    );
  }
  return (
    <form ref={ref} className="space-y-3" noValidate onSubmit={(e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      if (!String(fd.get("full_name") ?? "").trim()) { setRes({ error: "Informe o nome da pessoa.", field: "full_name" }); return; }
      start(async () => {
        const r = await inviteMember(fd);
        if (r.ok) { setRes({ link: r.link, entrega: r.entrega }); router.refresh(); }
        else setRes({ error: r.error, field: r.field });
      });
    }}>
      <div>
        <label className="label" htmlFor="cv-nome">Nome <span aria-hidden className="text-danger">*</span></label>
        <input id="cv-nome" name="full_name" className="input" maxLength={120} placeholder="Nome da pessoa" autoComplete="off" required
          aria-invalid={!!err("full_name")} aria-describedby={err("full_name") ? "cv-nome-e" : undefined} />
        {err("full_name") && <p id="cv-nome-e" className="mt-1 text-small text-danger">{err("full_name")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="cv-funcao">Função</label>
        <select id="cv-funcao" name="function_key" className="input" value={fk} onChange={(e) => setFk(e.target.value)} aria-describedby="cv-funcao-d">
          {opts.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
        </select>
        <p id="cv-funcao-d" className="hint">{atual?.description}</p>
      </div>
      <div>
        <label className="label" htmlFor="cv-email">E-mail da pessoa <span aria-hidden className="text-danger">*</span></label>
        <input id="cv-email" name="email" type="email" required className="input" placeholder="nome@escritorio.com.br" autoComplete="off"
          aria-invalid={!!err("email")} aria-describedby={err("email") ? "cv-email-e cv-email-h" : "cv-email-h"} />
        <p id="cv-email-h" className="hint">É com este e-mail que ela entra (Google ou e-mail e senha). Depois de convidar, você também pode copiar o link do convite e mandar por WhatsApp.</p>
        {err("email") && <p id="cv-email-e" className="mt-1 text-small text-danger">{err("email")}</p>}
      </div>
      <details className="rounded-lg border border-line px-3 py-2 text-sm">
        <summary className="cursor-pointer py-1 font-medium text-ink">OAB da pessoa (opcional)</summary>
        <div className="mt-2 grid grid-cols-[90px_1fr] gap-2">
          <select name="oab_uf" className="input" aria-label="UF da OAB" defaultValue=""><option value="">UF</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
          <input name="oab_number" className="input mono" placeholder="Número" aria-label="Número da OAB" inputMode="numeric" maxLength={14}
            aria-invalid={!!err("oab_number")} />
        </div>
        <p className="hint">Se esta OAB já é monitorada, as publicações dela passam a nascer com esta pessoa como responsável.</p>
      </details>
      {res?.error && !["email", "full_name"].includes(res.field ?? "") && <p role="alert" className="text-sm text-danger">{res.error}</p>}
      <Rodape dref={dref}>
        <button className="btn-primary" disabled={pending || !fk}>{pending ? "Convidando…" : "Convidar"}</button>
      </Rodape>
    </form>
  );
}

export function InviteActions({ id, email }: { id: string; email: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [link, setLink] = useState<{ url: string; entrega?: "enviado" | "falhou" } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
      <div className="flex gap-2">
        <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending}
          onClick={() => { setErr(null); start(async () => { const r = await resendInvite(id); if (r.ok) { setLink({ url: r.link, entrega: r.entrega }); router.refresh(); } else setErr(r.error); }); }}>
          Novo link
        </button>
        <button type="button" className="btn-ghost px-3 py-1.5 text-small text-danger" disabled={pending}
          onClick={async () => { if (!(await confirmar(`Cancelar o convite de ${email}? O link deixa de funcionar.`))) return; setErr(null); start(async () => { const r = await revokeInvite(id); if (r.ok) router.refresh(); else setErr(r.error); }); }}>
          Cancelar
        </button>
      </div>
      {err && <span role="alert" className="text-small text-danger">{err}</span>}
      {link && <div className="w-full max-w-sm"><CopyLink link={link.url} intro={textoEntrega(link.entrega, true)}
        alerta={link.entrega === "falhou" ? "Não conseguimos enviar o e-mail. Copie o link e mande para a pessoa." : null} /></div>}
    </div>
  );
}

/* ---------------- Menu por pessoa ---------------- */

export type MemberView = {
  id: string; name: string; role: "owner" | "admin" | "member"; functionKey: string; oabUf: string | null; oabNumber: string | null; isSelf: boolean;
  exceptions: Partial<Record<Perm, boolean>>;
};

export function MemberMenu({ m, funcoes, people, canManage, actorIsAdmin }: {
  m: MemberView; funcoes: FuncaoOpt[]; people: { id: string; name: string }[]; canManage: boolean; actorIsAdmin: boolean;
}) {
  const fnRef = useRef<HTMLDialogElement>(null);
  const accRef = useRef<HTMLDialogElement>(null);
  const oabRef = useRef<HTMLDialogElement>(null);
  const revRef = useRef<HTMLDialogElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const socioAlvo = m.role === "admin" && !actorIsAdmin;
  // Por que não dá para mudar (o diálogo abre só para ver)
  const motivo = m.isSelf ? (m.role === "member" ? "Você não pode mudar o próprio acesso." : null)
    : m.role === "owner" ? "O titular tem todos os acessos." : socioAlvo ? "Só sócios mexem no acesso de outro sócio." : !canManage ? "Sua função não gerencia a equipe." : null;
  const editavel = canManage && !m.isSelf && m.role !== "owner" && !socioAlvo;
  const motivoRevogar = m.isSelf ? "Você não pode revogar o seu próprio acesso." : m.role === "owner" ? "O titular não pode ser revogado." : !editavel ? motivo : null;
  // O item do menu some quando o <details> fecha: o foco volta para o botão "…" (summary).
  const open = (r: RefObject<HTMLDialogElement | null>) => {
    const summary = menuRef.current?.querySelector("summary") ?? null;
    if (menuRef.current) menuRef.current.open = false;
    abrirModal(r.current, summary);
  };
  const item = (label: string, onClick: () => void, disabled: boolean, sub?: string | null, danger?: boolean) => (
    <li>
      <button type="button" role="menuitem" disabled={disabled} onClick={onClick}
        className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-sunken disabled:cursor-not-allowed disabled:hover:bg-transparent ${danger ? "text-danger" : ""}`}>
        <span className={disabled ? "opacity-50" : ""}>{label}</span>
        {sub && <span className="block text-small text-muted">{sub}</span>}
      </button>
    </li>
  );
  const podeOab = m.isSelf || (canManage && !socioAlvo && (actorIsAdmin || m.role !== "owner"));
  return (
    <>
      <details ref={menuRef} className="relative">
        <summary className="btn-ghost list-none px-2.5 py-1.5" aria-label={`Ações de ${m.name}`}><MoreHorizontal size={16} aria-hidden /></summary>
        <div className="card-raised absolute right-0 z-30 mt-1.5 w-64 p-1.5">
          <ul role="menu" aria-label={`Ações de ${m.name}`}>
            {item("Mudar função", () => open(fnRef), false)}
            {item("Ajustar acessos", () => open(accRef), false)}
            {item(m.isSelf ? "Editar minha OAB" : "Editar OAB", () => open(oabRef), !podeOab)}
            {item("Revogar acesso", () => open(revRef), !editavel, motivoRevogar, true)}
          </ul>
        </div>
      </details>
      <FunctionDialog dref={fnRef} m={m} funcoes={funcoes} actorIsAdmin={actorIsAdmin} editavel={editavel} motivo={motivo} />
      <AccessDrawer dref={accRef} m={m} funcoes={funcoes} editavel={editavel} motivo={motivo} />
      {podeOab && <OabDialog dref={oabRef} m={m} />}
      {editavel && <RevokeDialog dref={revRef} m={m} people={people.filter((p) => p.id !== m.id)} />}
    </>
  );
}

function FunctionDialog({ dref, m, funcoes, actorIsAdmin, editavel, motivo }: {
  dref: RefObject<HTMLDialogElement | null>; m: MemberView; funcoes: FuncaoOpt[]; actorIsAdmin: boolean; editavel: boolean; motivo: string | null;
}) {
  const router = useRouter();
  const atual = m.role === "owner" ? "socio" : m.functionKey;
  const [v, setV] = useState(atual);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal dref={dref} title={`Função de ${m.name}`}>
      <form onSubmit={(e) => {
        e.preventDefault(); setMsg(null);
        if (!editavel) return;
        start(async () => { const r = await changeMemberFunction(m.id, v); if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg({ ok: false, text: r.error }); });
      }}>
        <fieldset className="space-y-2">
          <legend className="label">Função</legend>
          {funcoes.map((f) => {
            const off = !editavel || (f.base === "admin" && !actorIsAdmin);
            return (
              <label key={f.key} className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${v === f.key ? "border-brand bg-brand-50" : "border-line"} ${off ? "" : "cursor-pointer"}`}>
                <input type="radio" name="fn" className="mt-1" checked={v === f.key} disabled={off} onChange={() => setV(f.key)} />
                <span className={off && v !== f.key ? "opacity-60" : ""}><span className="font-semibold">{f.name}</span>{f.base === "admin" && <span className="badge ml-2 border-line">gerencia o escritório</span>}
                  <span className="block text-small font-normal text-muted">{f.description}</span></span>
              </label>
            );
          })}
        </fieldset>
        {editavel
          ? <p className="mt-3 text-small text-muted">Os ajustes de acesso feitos só para esta pessoa continuam valendo.</p>
          : motivo && <p className="mt-3 rounded-lg bg-sunken px-3 py-2 text-small text-ink-2">{motivo}</p>}
        <Msg m={msg} />
        <Rodape dref={dref}>
          {editavel && <button className="btn-primary" disabled={pending || v === atual}>{pending ? "Salvando…" : "Mudar função"}</button>}
        </Rodape>
      </form>
    </Modal>
  );
}

/** Acessos efetivos de um membro: padrão da função + exceções. */
function efetivos(base: Set<Perm>, exc: Partial<Record<Perm, boolean>>) {
  const s = new Set(base);
  for (const [p, v] of Object.entries(exc) as [Perm, boolean][]) { if (v) s.add(p); else s.delete(p); }
  return s;
}

function AccessDrawer({ dref, m, funcoes, editavel, motivo }: {
  dref: RefObject<HTMLDialogElement | null>; m: MemberView; funcoes: FuncaoOpt[]; editavel: boolean; motivo: string | null;
}) {
  const router = useRouter();
  const uid = useId();
  const fn = funcoes.find((f) => f.key === (m.role === "owner" ? "socio" : m.functionKey));
  const socio = m.role === "owner" || m.role === "admin";
  const base = new Set<Perm>(fn?.perms ?? []);
  const inicial = efetivos(base, m.exceptions);
  const [sel, setSel] = useState<Set<Perm>>(inicial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const chaves = ALL_PERMS.filter((p) => !OWNER_ONLY_PERMS.includes(p));
  const mudou = chaves.filter((p) => sel.has(p) !== inicial.has(p));
  const podeEditar = editavel && !socio;
  const salvar = () => {
    setMsg(null);
    // exceção só onde difere da função; igual à função = volta a seguir a função (null)
    const overrides: Record<string, boolean | null> = {};
    for (const p of mudou) overrides[p] = sel.has(p) === base.has(p) ? null : sel.has(p);
    start(async () => {
      const r = await setMemberPermissions(m.id, overrides);
      if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg({ ok: false, text: r.error });
    });
  };
  return (
    <Drawer dref={dref} title={`Acessos de ${m.name}`} eyebrow={<>Função: <span className="normal-case tracking-normal text-ink">{m.role === "owner" ? "Sócio(a) (titular)" : fn?.name ?? "—"}</span></>}
      footer={<>
        <Msg m={msg} />
        {podeEditar && <button type="button" className="btn-ghost mr-auto" disabled={pending || chaves.every((p) => sel.has(p) === base.has(p))} onClick={() => setSel(new Set(base))}>Voltar ao padrão da função</button>}
        <button type="button" className="btn-ghost" onClick={() => { setSel(inicial); dref.current?.close(); }}>{podeEditar ? "Cancelar" : "Fechar"}</button>
        {podeEditar && <button type="button" className="btn-primary" disabled={pending || !mudou.length} onClick={salvar}>{pending ? "Salvando…" : mudou.length ? `Salvar acessos (${mudou.length})` : "Salvar acessos"}</button>}
      </>}>
      {socio
        ? <p className="mb-4 rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-ink-2">Sócio(a) tem todos os acessos. Isso não muda.{m.role === "owner" ? " Só o titular pode, além disso, começar do zero." : " Para limitar, mude a função da pessoa."}</p>
        : podeEditar
          ? <p className="mb-4 text-sm text-muted">Comece pela função; ligue ou desligue só o que for diferente para esta pessoa. O que difere da função aparece como &quot;ajustado&quot;.</p>
          : motivo && <p className="mb-4 rounded-lg bg-sunken px-3 py-2 text-sm text-ink-2">{motivo}</p>}
      <PermSwitches idPrefix={uid} value={socio ? new Set(chaves) : sel} onChange={podeEditar ? setSel : undefined} base={socio ? undefined : base}
        locked={socio || !podeEditar} funcaoDeSocio={socio} />
    </Drawer>
  );
}

function OabDialog({ dref, m }: { dref: RefObject<HTMLDialogElement | null>; m: MemberView }) {
  const router = useRouter();
  const uid = useId();
  const [uf, setUf] = useState(m.oabUf ?? "");
  const [num, setNum] = useState(m.oabNumber ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal dref={dref} title={m.isSelf ? "Sua OAB" : `OAB de ${m.name}`}>
      <p className="-mt-2 mb-4 text-sm text-ink-2">Com a OAB, buscamos no DJEN as publicações em nome {m.isSelf ? "de você" : "desta pessoa"} e elas chegam na caixa de Publicações, já com responsável.</p>
      <form onSubmit={(e) => {
        e.preventDefault(); setMsg(null);
        start(async () => {
          const r = await setMemberOab(m.id, { uf, number: num });
          if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
          if (r.aviso) { setMsg({ ok: true, text: r.aviso }); router.refresh(); return; }
          dref.current?.close(); router.refresh();
        });
      }}>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <div>
            <label className="label" htmlFor={`${uid}-n`}>Número da OAB</label>
            <input id={`${uid}-n`} className="input mono" value={num} onChange={(e) => setNum(e.target.value.replace(/[^0-9A-Za-z.\-/ ]/g, ""))} maxLength={14} inputMode="numeric" aria-describedby={`${uid}-h`} />
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-uf`}>UF</label>
            <select id={`${uid}-uf`} className="input" value={uf} onChange={(e) => setUf(e.target.value)}><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
          </div>
        </div>
        <p id={`${uid}-h`} className="hint">Só o número, como na carteira. Pontos e zeros à esquerda não fazem diferença. Deixe em branco para remover.</p>
        <Msg m={msg} />
        <Rodape dref={dref}>
          <button className="btn-primary" disabled={pending || (uf === (m.oabUf ?? "") && num === (m.oabNumber ?? ""))}>{pending ? "Salvando…" : "Salvar OAB"}</button>
        </Rodape>
      </form>
    </Modal>
  );
}

function RevokeDialog({ dref, m, people }: { dref: RefObject<HTMLDialogElement | null>; m: MemberView; people: { id: string; name: string }[] }) {
  const router = useRouter();
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal dref={dref} title={`Revogar o acesso de ${m.name}?`}>
      <form onSubmit={(e) => {
        e.preventDefault(); setMsg(null);
        start(async () => { const r = await revokeMember(m.id, to || null); if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg({ ok: false, text: r.error }); });
      }}>
        <p className="text-sm text-ink-2">A pessoa deixa de entrar no escritório na hora. O histórico e o que ela fez continuam na trilha de auditoria.</p>
        <label className="label mt-3" htmlFor={`rv-${m.id}`}>Passar tarefas, prazos e processos em aberto para</label>
        <select id={`rv-${m.id}`} className="input" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Ninguém (ficam sem responsável)</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <p className="mt-2 text-small text-danger">Irreversível: para voltar, será preciso um novo convite.</p>
        <Msg m={msg} />
        <Rodape dref={dref}>
          <button className="btn bg-danger text-on-danger hover:opacity-90" disabled={pending}>{pending ? "Revogando…" : "Revogar acesso"}</button>
        </Rodape>
      </form>
    </Modal>
  );
}
