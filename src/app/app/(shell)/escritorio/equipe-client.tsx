"use client";
import { useId, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontal, X } from "lucide-react";
import { UFS } from "@/lib/plans";
import { PERM_GROUPS, PERM_TAG_LABEL, ADMIN_ONLY_PERMS, OWNER_ONLY_PERMS, type Perm } from "@/lib/permissions";
import { inviteMember, resendInvite, revokeInvite, changeMemberFunction, setMemberPermissions, setMemberOab, revokeMember } from "../../_actions/escritorio";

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
    <dialog ref={dref} aria-labelledby={id} className={`m-auto max-h-[90dvh] overflow-y-auto rounded-[14px] border border-line bg-sheet p-0 text-ink shadow-overlay backdrop:bg-ink/35 backdrop:backdrop-blur-[2px] ${wide ? "w-[min(94vw,720px)]" : "w-[min(92vw,460px)]"}`}>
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

function CopyLink({ link, intro }: { link: string; intro: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg bg-sunken p-3 text-sm">
      <p>{intro}</p>
      <code className="mono mt-2 block break-all text-xs">{link}</code>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn-ghost" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { /* sem permissão */ } }}>
          {copied ? "Copiado!" : "Copiar link"}
        </button>
        <a className="btn-ghost" href={`https://wa.me/?text=${encodeURIComponent(`Convite para a equipe no Advogando: ${link}`)}`} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>
      </div>
    </div>
  );
}

/* ---------------- Convite ---------------- */

export function InviteForm({ funcoes, canInviteAdmin }: { funcoes: FuncaoOpt[]; canInviteAdmin: boolean }) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const opts = funcoes.filter((f) => canInviteAdmin || f.base !== "admin");
  const [fk, setFk] = useState(opts.find((f) => f.key === "advogado")?.key ?? opts[0]?.key ?? "");
  const [pending, start] = useTransition();
  const [res, setRes] = useState<{ link?: string; error?: string; field?: string } | null>(null);
  const atual = opts.find((f) => f.key === fk);
  const err = (f: string) => (res?.field === f ? res.error : null);
  return (
    <form ref={ref} className="mt-3 space-y-3" noValidate onSubmit={(e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      start(async () => {
        const r = await inviteMember(fd);
        if (r.ok) { setRes({ link: r.link }); ref.current?.reset(); router.refresh(); }
        else setRes({ error: r.error, field: r.field });
      });
    }}>
      <div>
        <label className="label" htmlFor="cv-nome">Nome</label>
        <input id="cv-nome" name="full_name" className="input" maxLength={120} placeholder="Como a pessoa aparece na equipe" autoComplete="off" />
      </div>
      <div>
        <label className="label" htmlFor="cv-email">E-mail</label>
        <input id="cv-email" name="email" type="email" required className="input" placeholder="pessoa@escritorio.com.br" autoComplete="off"
          aria-invalid={!!err("email")} aria-describedby={err("email") ? "cv-email-e" : undefined} />
        {err("email") && <p id="cv-email-e" className="mt-1 text-small text-danger">{err("email")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="cv-funcao">Função</label>
        <select id="cv-funcao" name="function_key" className="input" value={fk} onChange={(e) => setFk(e.target.value)} aria-describedby="cv-funcao-d">
          {opts.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
        </select>
        <p id="cv-funcao-d" className="hint">{atual?.description}</p>
      </div>
      <fieldset>
        <legend className="label">OAB (opcional)</legend>
        <div className="grid grid-cols-[90px_1fr] gap-2">
          <select name="oab_uf" className="input" aria-label="UF da OAB" defaultValue=""><option value="">UF</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
          <input name="oab_number" className="input mono" placeholder="Número" aria-label="Número da OAB" inputMode="numeric" maxLength={10}
            aria-invalid={!!err("oab_number")} />
        </div>
        <p className="hint">Se esta OAB já é monitorada, as publicações dela passam a nascer com esta pessoa como responsável.</p>
      </fieldset>
      {res?.error && !["email"].includes(res.field ?? "") && <p role="alert" className="text-sm text-danger">{res.error}</p>}
      <button className="btn-primary" disabled={pending || !fk}>{pending ? "Criando…" : "Criar convite"}</button>
      {res?.link && <CopyLink link={res.link} intro="Convite criado. Vale 7 dias. Avisamos a pessoa por e-mail; se preferir, envie o link. Ela entra com o e-mail convidado e aceita." />}
    </form>
  );
}

export function InviteActions({ id, email }: { id: string; email: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [link, setLink] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-2">
        <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending}
          onClick={() => { setErr(null); start(async () => { const r = await resendInvite(id); if (r.ok) { setLink(r.link); router.refresh(); } else setErr(r.error); }); }}>
          Novo link
        </button>
        <button type="button" className="btn-ghost px-3 py-1.5 text-small text-danger" disabled={pending}
          onClick={() => { if (!window.confirm(`Cancelar o convite de ${email}? O link deixa de funcionar.`)) return; setErr(null); start(async () => { const r = await revokeInvite(id); if (r.ok) router.refresh(); else setErr(r.error); }); }}>
          Cancelar
        </button>
      </div>
      {err && <span role="alert" className="text-small text-danger">{err}</span>}
      {link && <div className="w-full max-w-sm"><CopyLink link={link} intro="Novo link gerado (o anterior não vale mais)." /></div>}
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
  const protegido = m.role === "owner";
  const socioAlvo = m.role === "admin" && !actorIsAdmin;
  const motivo = m.isSelf ? "Você não pode mudar o próprio acesso." : protegido ? "O titular tem acesso total e não pode ser revogado." : socioAlvo ? "Só sócios mexem no acesso de outro sócio." : !canManage ? "Sua função não gerencia a equipe." : null;
  // O item do menu some quando o <details> fecha: o foco volta para o botão "…" (summary).
  const open = (r: RefObject<HTMLDialogElement | null>) => {
    const summary = menuRef.current?.querySelector("summary") ?? null;
    if (menuRef.current) menuRef.current.open = false;
    abrirModal(r.current, summary);
  };
  const item = (label: string, onClick: () => void, disabled: boolean, danger?: boolean) => (
    <li>
      <button type="button" role="menuitem" disabled={disabled} onClick={onClick} title={disabled && motivo ? motivo : undefined}
        className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-50 ${danger ? "text-danger" : ""}`}>
        {label}
      </button>
    </li>
  );
  const bloqueado = !!motivo;
  const podeOab = m.isSelf || (canManage && !socioAlvo);
  return (
    <>
      <details ref={menuRef} className="relative">
        <summary className="btn-ghost list-none px-2.5 py-1.5" aria-label={`Ações para ${m.name}`}><MoreHorizontal size={16} aria-hidden /></summary>
        <div className="card-raised absolute right-0 z-30 mt-1.5 w-60 p-1.5">
          <ul role="menu" aria-label={`Ações para ${m.name}`}>
            {item("Mudar função", () => open(fnRef), bloqueado)}
            {item("Ajustar acessos", () => open(accRef), bloqueado)}
            {item(m.isSelf ? "Editar minha OAB" : "Editar OAB", () => open(oabRef), !podeOab)}
            {item("Revogar acesso", () => open(revRef), bloqueado, true)}
          </ul>
          {motivo && <p className="border-t border-line px-3 py-2 text-small text-muted">{motivo}</p>}
        </div>
      </details>
      {!bloqueado && <FunctionDialog dref={fnRef} m={m} funcoes={funcoes} actorIsAdmin={actorIsAdmin} />}
      {!bloqueado && <AccessDialog dref={accRef} m={m} funcoes={funcoes} />}
      {podeOab && <OabDialog dref={oabRef} m={m} />}
      {!bloqueado && <RevokeDialog dref={revRef} m={m} people={people.filter((p) => p.id !== m.id)} />}
    </>
  );
}

function FunctionDialog({ dref, m, funcoes, actorIsAdmin }: { dref: RefObject<HTMLDialogElement | null>; m: MemberView; funcoes: FuncaoOpt[]; actorIsAdmin: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(m.functionKey);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal dref={dref} title={`Função de ${m.name}`}>
      <form onSubmit={(e) => {
        e.preventDefault(); setMsg(null);
        start(async () => { const r = await changeMemberFunction(m.id, v); if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg({ ok: false, text: r.error }); });
      }}>
        <fieldset className="space-y-2">
          <legend className="sr-only">Escolha a função</legend>
          {funcoes.map((f) => {
            const off = f.base === "admin" && !actorIsAdmin;
            return (
              <label key={f.key} className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${v === f.key ? "border-brand bg-brand-50" : "border-line"} ${off ? "opacity-50" : "cursor-pointer"}`}>
                <input type="radio" name="fn" className="mt-1" checked={v === f.key} disabled={off} onChange={() => setV(f.key)} />
                <span><span className="font-semibold">{f.name}</span>{f.base === "admin" && <span className="badge ml-2 border-line">gerencia o escritório</span>}
                  <span className="block text-small font-normal text-muted">{f.description}</span></span>
              </label>
            );
          })}
        </fieldset>
        <p className="mt-3 text-small text-muted">Os ajustes de acesso feitos só para esta pessoa continuam valendo.</p>
        <div className="mt-3 flex items-center justify-end gap-2">
          <Msg m={msg} />
          <button className="btn-primary" disabled={pending || v === m.functionKey}>{pending ? "Salvando…" : "Mudar função"}</button>
        </div>
      </form>
    </Modal>
  );
}

type Tri = "padrao" | "permitir" | "bloquear";

function AccessDialog({ dref, m, funcoes }: { dref: RefObject<HTMLDialogElement | null>; m: MemberView; funcoes: FuncaoOpt[] }) {
  const router = useRouter();
  const fn = funcoes.find((f) => f.key === m.functionKey);
  const base = new Set<Perm>(fn?.perms ?? []);
  const inicial = (p: Perm): Tri => (m.exceptions[p] === true ? "permitir" : m.exceptions[p] === false ? "bloquear" : "padrao");
  const [state, setState] = useState<Partial<Record<Perm, Tri>>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const valor = (p: Perm) => state[p] ?? inicial(p);
  const mudou = Object.entries(state).filter(([p, v]) => v !== inicial(p as Perm));
  return (
    <Modal dref={dref} title={`Acessos de ${m.name}`} wide>
      <p className="text-sm text-muted">Parte da função <strong className="text-ink">{fn?.name ?? "—"}</strong>. Mude só o que for exceção para esta pessoa.</p>
      <form className="mt-3" onSubmit={(e) => {
        e.preventDefault(); setMsg(null);
        const overrides: Record<string, boolean | null> = {};
        for (const [p, v] of mudou) overrides[p] = v === "permitir" ? true : v === "bloquear" ? false : null;
        start(async () => {
          const r = await setMemberPermissions(m.id, overrides);
          if (r.ok) { setState({}); dref.current?.close(); router.refresh(); } else setMsg({ ok: false, text: r.error });
        });
      }}>
        <div className="space-y-4">
          {PERM_GROUPS.map((g) => (
            <fieldset key={g.key}>
              <legend className="eyebrow mb-1">{g.label}</legend>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {g.perms.filter((p) => !OWNER_ONLY_PERMS.includes(p.key)).map((p) => {
                  const soSocio = ADMIN_ONLY_PERMS.includes(p.key) && m.role !== "admin";
                  const v = valor(p.key);
                  const efetivo = v === "permitir" ? true : v === "bloquear" ? false : base.has(p.key);
                  return (
                    <li key={p.key} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1">
                        {p.label}
                        {p.tags?.map((t) => <span key={t} className={`badge ml-1.5 ${t === "irreversivel" ? "border-danger/30 text-danger" : "border-line text-muted"}`}>{PERM_TAG_LABEL[t]}</span>)}
                        <span className="sr-only">{efetivo ? " (tem acesso)" : " (sem acesso)"}</span>
                      </span>
                      <span className={`text-xs ${efetivo ? "text-brand" : "text-muted"}`} aria-hidden>{efetivo ? "Sim" : "Não"}</span>
                      <select aria-label={`${p.label}: ajuste`} className="input w-44 py-1 sm:text-small" value={v} disabled={soSocio}
                        onChange={(e) => setState({ ...state, [p.key]: e.target.value as Tri })}>
                        <option value="padrao">Como a função ({base.has(p.key) ? "sim" : "não"})</option>
                        <option value="permitir">Permitir</option>
                        <option value="bloquear">Bloquear</option>
                      </select>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ))}
        </div>
        <div className="sticky bottom-0 mt-4 flex items-center justify-end gap-2 bg-sheet py-2">
          <Msg m={msg} />
          <span className="text-small tabular text-muted">{mudou.length ? `${mudou.length} ajuste(s) a salvar` : "Nada alterado"}</span>
          <button className="btn-primary" disabled={pending || !mudou.length}>{pending ? "Salvando…" : "Salvar acessos"}</button>
        </div>
      </form>
    </Modal>
  );
}

function OabDialog({ dref, m }: { dref: RefObject<HTMLDialogElement | null>; m: MemberView }) {
  const router = useRouter();
  const [uf, setUf] = useState(m.oabUf ?? "");
  const [num, setNum] = useState(m.oabNumber ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal dref={dref} title={m.isSelf ? "Minha OAB" : `OAB de ${m.name}`}>
      <form onSubmit={(e) => {
        e.preventDefault(); setMsg(null);
        start(async () => { const r = await setMemberOab(m.id, { uf, number: num }); if (r.ok) { dref.current?.close(); router.refresh(); } else setMsg({ ok: false, text: r.error }); });
      }}>
        <div className="grid grid-cols-[90px_1fr] gap-2">
          <select className="input" aria-label="UF da OAB" value={uf} onChange={(e) => setUf(e.target.value)}><option value="">UF</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
          <input className="input mono" aria-label="Número da OAB" value={num} onChange={(e) => setNum(e.target.value.replace(/[^0-9A-Za-z]/g, ""))} maxLength={10} inputMode="numeric" placeholder="Número" />
        </div>
        <p className="hint">Deixe em branco para remover. Para monitorar publicações, inclua a OAB na parte Captura.</p>
        <div className="mt-3 flex items-center justify-end gap-2">
          <Msg m={msg} />
          <button className="btn-primary" disabled={pending || (uf === (m.oabUf ?? "") && num === (m.oabNumber ?? ""))}>{pending ? "Salvando…" : "Salvar"}</button>
        </div>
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
        <div className="mt-4 flex items-center justify-end gap-2">
          <Msg m={msg} />
          <button type="button" className="btn-ghost" onClick={() => dref.current?.close()}>Voltar</button>
          <button className="btn bg-danger text-on-danger hover:opacity-90" disabled={pending}>{pending ? "Revogando…" : "Revogar acesso"}</button>
        </div>
        <p className="mt-2 text-right text-small text-danger">Irreversível: para voltar, será preciso um novo convite.</p>
      </form>
    </Modal>
  );
}
