"use client";
import { useEffect, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import { Plus } from "lucide-react";
import { Carimbo } from "@/components/app/bits";
import { confirmarDescarte } from "@/components/app/descartar";
import { confirmar } from "@/components/app/confirmar";

type R = { ok: true } | { ok: false; error: string };

const DESCARTAR = "Descartar o que você preencheu?";

/**
 * O formulário tem algo digitado que ainda não foi salvo?
 * Compara cada campo com o valor inicial (defaultValue / defaultChecked / defaultSelected).
 * Em campos controlados o React espelha value em defaultValue, e a comparação não vê diferença: por isso
 * o formulário (ou o campo) que tiver data-dirty="1" (ou "true") conta como alterado. Formulários com
 * campos controlados devem marcar data-dirty enquanto houver algo não salvo (ex.: processos/novo-form, lote).
 * Campos dentro de [data-dirty-ignore] não contam (ex.: select controlado que salva sozinho).
 */
export function isFormDirty(root: Element | null): boolean {
  if (!root) return false;
  const SUJO = "[data-dirty='1'], [data-dirty='true']";
  if (root.matches(SUJO) || root.querySelector(SUJO)) return true;
  const els = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select");
  for (const el of els) {
    if (el.disabled || el.closest("[data-dirty-ignore]")) continue;
    if (el instanceof HTMLSelectElement) {
      if (selectDirty(el)) return true;
      continue;
    }
    if (el instanceof HTMLInputElement) {
      if (["hidden", "submit", "button", "reset", "file"].includes(el.type)) continue;
      if (el.type === "checkbox" || el.type === "radio") { if (el.checked !== el.defaultChecked) return true; continue; }
    }
    if (el.value !== el.defaultValue) return true;
  }
  return false;
}

/**
 * Select mudou em relação ao inicial? Sem nenhuma opção com defaultSelected (select sem defaultValue
 * ou controlado), o navegador começa na primeira opção habilitada: essa é a referência.
 */
function selectDirty(el: HTMLSelectElement): boolean {
  const opts = [...el.options];
  if (!opts.length) return false;
  if (el.multiple) return opts.some((o) => o.selected !== o.defaultSelected);
  let inicial = -1;
  opts.forEach((o, i) => { if (o.defaultSelected) inicial = i; }); // com várias marcadas, vale a última
  if (inicial < 0) inicial = opts.findIndex((o) => !o.disabled);
  if (inicial < 0) inicial = 0;
  return el.selectedIndex !== inicial;
}

/** Põe o foco no primeiro campo preenchível dentro de `root` (ao abrir um formulário de "novo"). */
export function focusFirstField(root: Element | null) {
  if (!root) return;
  const el = [...root.querySelectorAll<HTMLElement>("input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])")]
    .find((e) => e.offsetParent !== null && !e.closest("[aria-hidden='true']"));
  el?.focus({ preventScroll: true });
}

/** Avisa o navegador antes de sair da página com formulário preenchido. */
function useLeaveGuard(ref: RefObject<Element | null>, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isFormDirty(ref.current)) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [ref, enabled]);
}

/**
 * Botão que chama uma server action (já com os argumentos ligados via .bind) e mostra o erro, se houver.
 * `disabled` desliga o botão; `describedBy` liga o botão a uma legenda (aria-describedby) que explica o porquê.
 */
export function ActionButton({ action, children, className = "btn-ghost", confirm: confirmMsg, title, disabled = false, describedBy, doneText }: {
  action: () => Promise<R>; children: ReactNode; className?: string; confirm?: string; title?: string; disabled?: boolean; describedBy?: string;
  /** Mensagem curta mostrada por alguns segundos quando a ação dá certo (ex.: "Feito."). */
  doneText?: string;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 4000);
    return () => clearTimeout(t);
  }, [done]);
  // O erro some sozinho depois de 10 s (a pessoa já leu; um clique novo também o limpa).
  useEffect(() => {
    if (!err) return;
    const t = setTimeout(() => setErr(null), 10000);
    return () => clearTimeout(t);
  }, [err]);
  return (
    <span className="inline-flex max-w-full flex-col">
      <button type="button" title={title} className={className} disabled={pending || disabled}
        aria-describedby={describedBy} aria-busy={pending || undefined}
        onClick={async () => {
          if (disabled) return;
          if (confirmMsg && !(await confirmar(confirmMsg))) return;
          setErr(null);
          setDone(false);
          start(async () => {
            try {
              const r = await action();
              if (!r.ok) setErr(r.error);
              else if (doneText) setDone(true);
            } catch {
              setErr("Não foi possível concluir. Confira a conexão e tente de novo.");
            }
          });
        }}>
        {pending ? "…" : children}
      </button>
      {err && <span role="alert" className="mt-1.5 text-caption text-danger">{err}</span>}
      {done && doneText && <span role="status" className="mt-1.5"><Carimbo>{doneText}</Carimbo></span>}
    </span>
  );
}

/**
 * Formulário ligado a uma server action que recebe FormData. Limpa ao salvar.
 * Avisa antes de sair da página com dados não salvos.
 */
export function ActionForm({ action, children, className, submitLabel = "Salvar", onDone }: {
  /** Sucesso pode trazer um aviso (fica na tela por mais tempo no lugar de "Salvo."). */
  action: (fd: FormData) => Promise<R | { ok: true; aviso?: string }>; children: ReactNode; className?: string; submitLabel?: string; onDone?: () => void;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string; aviso?: boolean } | null>(null);
  useLeaveGuard(ref);
  // "Salvo." some sozinho; erro some quando a pessoa volta a mexer no formulário.
  useEffect(() => {
    if (!msg?.ok) return;
    const t = setTimeout(() => setMsg(null), msg.aviso ? 20_000 : 5000);
    return () => clearTimeout(t);
  }, [msg]);
  return (
    <form ref={ref} className={className} aria-busy={pending || undefined}
      onInput={() => { if (msg) setMsg(null); }}
      onChange={() => { if (msg) setMsg(null); }}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setMsg(null);
        start(async () => {
          try {
            const r = await action(fd);
            if (r.ok) {
              ref.current?.reset();
              const aviso = "aviso" in r && r.aviso ? r.aviso : null;
              setMsg(aviso ? { ok: true, text: aviso, aviso: true } : { ok: true, text: "Salvo." });
              onDone?.();
            }
            else setMsg({ ok: false, text: r.error });
          } catch {
            setMsg({ ok: false, text: "Não foi possível salvar. Confira a conexão e tente de novo." });
          }
        });
      }}>
      {children}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Salvando…" : submitLabel}</button>
        {msg && (msg.ok
          ? msg.aviso ? <span role="status" className="text-small text-ink">{msg.text}</span> : <span role="status"><Carimbo>{msg.text}</Carimbo></span>
          : <span role="status" className="text-small text-danger">{msg.text}</span>)}
      </div>
    </form>
  );
}

/**
 * Painel recolhível para formulários de "novo".
 * Ao fechar com algo preenchido, pede confirmação para descartar (e limpa os campos se confirmar).
 */
export function NewPanel({ label, children, open }: { label: string; children: ReactNode; open?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLeaveGuard(bodyRef);
  // Abre quando a URL pede (?novo=1), também em navegação no cliente.
  useEffect(() => {
    if (open && ref.current && !ref.current.open) ref.current.open = true;
    // Aberto pelo "+ Novo" (?novo=1): foco no primeiro campo, para já digitar.
    if (open) requestAnimationFrame(() => focusFirstField(bodyRef.current));
  }, [open]);
  return (
    <details ref={ref} className="card group p-0" open={open || undefined}
      onToggle={(e) => { if (e.currentTarget.open && !open) requestAnimationFrame(() => focusFirstField(bodyRef.current)); }}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-[14px] px-5 py-3.5 text-ui text-ink transition-colors hover:bg-sunken group-open:rounded-b-none [&::-webkit-details-marker]:hidden"
        onClick={(e) => {
          const d = ref.current;
          if (!d?.open) return; // abrindo
          if (isFormDirty(bodyRef.current)) {
            // Pergunta no diálogo do app ("Continuar editando" / "Descartar"); só fecha se descartar.
            e.preventDefault();
            void confirmarDescarte({ titulo: DESCARTAR }).then((sim) => {
              if (!sim) return;
              bodyRef.current?.querySelectorAll("form").forEach((f) => f.reset());
              if (ref.current) ref.current.open = false;
            });
          }
        }}>
        {label}<Plus size={16} aria-hidden className="shrink-0 text-muted transition-transform group-open:rotate-45" />
      </summary>
      <div ref={bodyRef} className="border-t border-line px-5 py-5">{children}</div>
    </details>
  );
}
