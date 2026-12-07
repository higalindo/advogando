"use client";
import Link from "@/components/link";
import { useRouter } from "@/lib/nav-painel";
import { useEffect, useRef, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { confirmarDescarte } from "@/components/app/descartar";
import { confirmar } from "@/components/app/confirmar";
import { modalNoTopo } from "@/lib/use-hotkeys";

/**
 * Botão de ação que, dando certo, fecha a gaveta (ex.: Excluir compromisso). Sem isso a gaveta
 * ficaria aberta mostrando "Não encontrado" para o item que acabou de sair.
 */
export function AcaoEFecha({ action, closeHref, confirm: confirmMsg, children, className = "btn-ghost" }: {
  action: () => Promise<{ ok: true } | { ok: false; error: string }>;
  closeHref: string; confirm?: string; children: ReactNode; className?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button type="button" className={className} disabled={pending} aria-busy={pending || undefined}
        onClick={async () => {
          if (confirmMsg && !(await confirmar(confirmMsg))) return;
          setErr(null);
          start(async () => {
            try {
              const r = await action();
              if (r.ok) router.push(closeHref, { scroll: false });
              else setErr(r.error);
            } catch {
              setErr("Não foi possível concluir. Confira a conexão e tente de novo.");
            }
          });
        }}>
        {pending ? "…" : children}
      </button>
      {err && <span role="alert" className="mt-1 text-small text-danger">{err}</span>}
    </span>
  );
}

/**
 * Casca da visão rápida em gaveta: foco ao abrir, Esc fecha (pergunta antes se um formulário dentro dela tem
 * alterações não salvas: [data-dirty="true"]), j/k ou Alt+setas navegam entre itens, Tab fica preso dentro da gaveta.
 * As setas sozinhas rolam o texto (não trocam de item). O conteúdo vem pronto do servidor.
 * `letras = false` (Escritório › Preferências › "Atalhos de uma letra" desligado): j/k não agem, só Alt+setas.
 * `teclas`: atalhos de uma letra que valem no item aberto (c, l, t), mostrados no rodapé.
 */
export function DrawerShell({ title, eyebrow, closeHref, prevHref, nextHref, pos, letras = true, teclas = [], children }: {
  title: string; eyebrow?: string; closeHref: string; prevHref?: string | null; nextHref?: string | null;
  pos?: { n: number; total: number } | null; letras?: boolean; teclas?: [string, string][]; children: ReactNode;
}) {
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  // Troca de item (j/k, setas, ‹ ›) dentro de uma transição: mostra "Carregando…" enquanto o servidor responde.
  const [navegando, startNav] = useTransition();
  const ir = (href: string) => startNav(() => router.push(href, { scroll: false }));
  const irRef = useRef(ir);
  irRef.current = ir;
  const viaLink = (href: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // nova aba: deixa o navegador
    e.preventDefault();
    ir(href);
  };

  useEffect(() => {
    opener.current = document.activeElement;
    panel.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      if (opener.current instanceof HTMLElement && document.contains(opener.current)) opener.current.focus();
    };
  }, []);

  const letrasRef = useRef(letras);
  letrasRef.current = letras;

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey) return;
      // Outro modal por cima (lista de atalhos, "Descartar?", diálogo da Agenda): a tecla é dele.
      const topo = modalNoTopo();
      if (topo && topo !== panel.current) return;
      // Alt+↓ / Alt+↑ trocam de item; setas sozinhas rolam o texto da gaveta.
      if (e.altKey) {
        if (typing(e.target)) return;
        if (e.key === "ArrowDown" && nextHref) { e.preventDefault(); irRef.current(nextHref); }
        else if (e.key === "ArrowUp" && prevHref) { e.preventDefault(); irRef.current(prevHref); }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        // Formulário com alteração (ex.: "Editar" o compromisso): pergunta antes de perder o que foi digitado.
        if (!panel.current?.querySelector('[data-dirty="true"]')) { router.push(closeHref, { scroll: false }); return; }
        void confirmarDescarte({ titulo: "Descartar o que foi alterado e fechar?" }).then((sim) => { if (sim) router.push(closeHref, { scroll: false }); });
        return;
      }
      if (typing(e.target)) return;
      const j = letrasRef.current && e.key === "j", k = letrasRef.current && e.key === "k";
      if (j && nextHref) { e.preventDefault(); irRef.current(nextHref); }
      else if (k && prevHref) { e.preventDefault(); irRef.current(prevHref); }
      else if (e.key === "Tab" && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router, closeHref, prevHref, nextHref]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <Link href={closeHref} scroll={false} aria-label="Fechar a visão rápida" tabIndex={-1} className="absolute inset-0 bg-scrim" />
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="qv-title" aria-busy={navegando || undefined}
        className="app-gaveta-dir relative flex h-full w-full max-w-xl flex-col border-l border-line bg-sheet shadow-overlay outline-none">
        {navegando && <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-brand" aria-hidden />}
        <div className="flex items-center gap-2 border-b border-line px-6 py-4">
          <div className="min-w-0 flex-1">
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            <h2 id="qv-title" className="mt-0.5 truncate text-title-2 text-ink">{title}</h2>
          </div>
          {pos && pos.total > 1 && (
            <div className="flex items-center gap-1 text-caption text-muted">
              {prevHref ? <Link href={prevHref} scroll={false} onClick={viaLink(prevHref)} className="btn-ghost px-2 py-1.5" aria-label="Item anterior (k)"><ChevronLeft size={15} /></Link> : <span className="btn-ghost px-2 py-1.5 opacity-40" aria-hidden><ChevronLeft size={15} /></span>}
              <span aria-live="polite" className="tabular-nums">{navegando ? "Carregando…" : `${pos.n} de ${pos.total}`}</span>
              {nextHref ? <Link href={nextHref} scroll={false} onClick={viaLink(nextHref)} className="btn-ghost px-2 py-1.5" aria-label="Próximo item (j)"><ChevronRight size={15} /></Link> : <span className="btn-ghost px-2 py-1.5 opacity-40" aria-hidden><ChevronRight size={15} /></span>}
            </div>
          )}
          <Link href={closeHref} scroll={false} className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar (Esc)"><X size={16} /></Link>
        </div>
        <div className={`relative min-h-0 flex-1 overflow-y-auto px-6 py-5 transition-opacity ${navegando ? "opacity-60" : ""}`}>{children}</div>
        <p className="border-t border-line bg-sunken px-6 py-2.5 text-caption text-muted pointer-coarse:hidden">
          Esc fecha{pos && pos.total > 1 ? (letras ? " · j / k passam de item" : " · Alt + setas passam de item") : ""}
          {letras && teclas.map(([k, l]) => <span key={k}> · <kbd className="mono rounded-sm border border-line bg-sheet px-1 text-ink-2">{k}</kbd> {l}</span>)}
        </p>
      </div>
    </div>
  );
}
