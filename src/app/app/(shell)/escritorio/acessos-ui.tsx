"use client";
import { useId, type ReactNode, type RefObject } from "react";
import { Lock, X } from "lucide-react";
import { PERM_TAG_LABEL, type Perm, type PermTag } from "@/lib/permissions";
import { gruposDaTela, TAG_CLS, soDeSocio } from "./catalogo";

/**
 * Gaveta lateral (dialog nativo): abre com abrirModal(ref.current) de equipe-client, fecha com Esc,
 * devolve o foco a quem abriu. Rodapé fixo com as ações.
 */
export function Drawer({ dref, title, eyebrow, children, footer }: {
  dref: RefObject<HTMLDialogElement | null>; title: string; eyebrow?: ReactNode; children: ReactNode; footer?: ReactNode;
}) {
  const id = useId();
  return (
    <dialog ref={dref} aria-labelledby={id}
      className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-full max-w-xl overflow-hidden border-0 border-l border-line bg-sheet p-0 text-ink shadow-overlay backdrop:bg-scrim backdrop:backdrop-blur-[1px]">
      <div className="flex h-full flex-col">
        <div className="flex items-start gap-3 border-b border-line px-6 py-5">
          <div className="min-w-0 flex-1">
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2 id={id} className="mt-0.5 break-words text-title-2 text-ink">{title}</h2>
          </div>
          <button type="button" className="-mr-2 grid size-10 shrink-0 place-items-center rounded-lg text-muted transition-quick hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
            onClick={() => dref.current?.close()} aria-label="Fechar"><X size={18} strokeWidth={1.5} aria-hidden /></button>
        </div>
        {/* relative: textos sr-only (absolute) ficam presos à área que rola, e não esticam o diálogo (rolagem sem fim). */}
        <div className="relative min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-sunken/50 px-6 py-4">{footer}</div>}
      </div>
    </dialog>
  );
}

export function TagBadge({ t }: { t: PermTag }) {
  return <span className={`badge ${TAG_CLS[t]}`}>{PERM_TAG_LABEL[t]}</span>;
}

/** Interruptor acessível (checkbox com role="switch"), com trilho e botão desenhados. */
export function Switch({ checked, onChange, disabled, label, describedBy }: {
  checked: boolean; onChange?: (v: boolean) => void; disabled?: boolean; label: string; describedBy?: string;
}) {
  return (
    <span className="relative inline-flex shrink-0 items-center">
      <input type="checkbox" role="switch" className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        checked={checked} disabled={disabled} aria-label={label} aria-describedby={describedBy}
        onChange={(e) => onChange?.(e.target.checked)} />
      <span aria-hidden className={`h-6 w-10 rounded-full border transition-quick peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand ${checked ? "border-brand bg-brand" : "border-line-strong/40 bg-sunken"} ${disabled ? "opacity-60" : ""}`} />
      <span aria-hidden className={`pointer-events-none absolute top-1 size-4 rounded-full bg-sheet shadow-sheet transition-quick ${checked ? "left-5" : "left-1"}`} />
    </span>
  );
}

/**
 * Lista de permissões com um interruptor por linha, nos grupos da tela.
 *  - `value`: o que está ligado;
 *  - `base`: o padrão da função (marca "ajustado" o que difere dela);
 *  - `locked`: só leitura (ex.: o(a) sócio(a) sempre tem tudo; quem não gerencia a equipe só vê);
 *  - `funcaoDeSocio`: false desliga e trava as permissões que só funções de sócio podem ter.
 */
export function PermSwitches({ value, onChange, base, locked, funcaoDeSocio = false, idPrefix }: {
  value: Set<Perm>; onChange?: (s: Set<Perm>) => void; base?: Set<Perm>; locked?: boolean; funcaoDeSocio?: boolean; idPrefix: string;
}) {
  return (
    <div className="space-y-5">
      {gruposDaTela().map((g) => (
        <fieldset key={g.key}>
          <legend className="eyebrow mb-1.5">{g.label}</legend>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {g.perms.map((p) => {
              const travadaSocio = !funcaoDeSocio && soDeSocio(p.key);
              const on = travadaSocio ? false : value.has(p.key);
              const ajustada = !!base && !travadaSocio && base.has(p.key) !== on;
              const did = `${idPrefix}-${p.key.replace(/\./g, "-")}`;
              return (
                <li key={p.key} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="text-ink">
                      {p.label}
                      {ajustada && <span className="badge ml-1.5 border-brand/30 bg-brand-50 text-brand-700">ajustado</span>}
                    </p>
                    {(p.desc || p.tags?.length || travadaSocio) && (
                      <div id={did} className="mt-0.5 flex flex-wrap items-center gap-1.5 text-small text-muted">
                        {p.desc && <span>{p.desc}</span>}
                        {p.tags?.map((t) => <TagBadge key={t} t={t} />)}
                        {travadaSocio && <span>Só para funções de sócio.</span>}
                      </div>
                    )}
                  </div>
                  {locked || travadaSocio
                    ? <span className="mt-0.5 inline-flex items-center gap-1 text-small text-muted"><Lock size={13} aria-hidden /><span className="sr-only">{on ? "Tem acesso" : "Sem acesso"}</span><Switch checked={on} disabled label={p.label} /></span>
                    : <span className="mt-0.5"><Switch checked={on} label={p.label} describedBy={p.desc || p.tags?.length ? did : undefined}
                        onChange={(v) => { const s = new Set(value); if (v) s.add(p.key); else s.delete(p.key); onChange?.(s); }} /></span>}
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}
