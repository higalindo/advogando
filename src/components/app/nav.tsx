"use client";
import { caminhoInterno } from "@/lib/dominio";
import Link from "@/components/link";
import { useRouter, usePainelPath, usePrecarregar } from "@/lib/nav-painel";
import { createPortal } from "react-dom";
import { useEffect, useId, useMemo, useRef, useState, useTransition, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Sun, Newspaper, CalendarDays, KanbanSquare, FolderOpen, Users, Wallet, Building2, LifeBuoy, Search, Plus, Menu, X, Bell,
  Check, Circle, TriangleAlert, Hourglass, Gavel, ListTodo, UserPlus, FilePlus2, Receipt, BookOpen, Keyboard, Compass, Clock,
  Handshake, MapPin, Files, Calculator, Ellipsis, type LucideIcon,
} from "lucide-react";
import { ChartColumn, ClipboardPaste } from "lucide-react";
import { normalizeBusca } from "@/lib/doc";
import { cnjDigits, maskCNJ } from "@/lib/cnj";
import { searchArticles } from "@/lib/help-articles";
import {
  NEW_MENU_EVENT, PALETTE_EVENT, STEPS_EVENT, openShortcuts, startTour, useDismiss,
} from "@/lib/use-hotkeys";
import { relTime } from "@/components/app/bits";
import { Logo } from "@/components/logo";
import { useFitDetails } from "@/components/app/fit-panel";
import {
  markNotificationRead, markAllNotificationsRead, setStepsHidden, markStepSeen, type PaletteItem,
} from "@/app/app/_actions/shell";
import { paletteSearchV2 } from "@/app/app/_actions/paleta";
import { processoJaCadastrado } from "@/app/app/_actions/paleta-cnj";
import { buscaValida, dicaBuscaCurta } from "@/components/app/busca-regras";
import { InstalarPainel } from "@/components/app/instalar-painel";
import { InstalarApp, iniciarCapturaInstalacao } from "@/components/app/instalar-app";

export const NAV = [
  { href: "/app/hoje", label: "Hoje", icon: Sun },
  { href: "/app/publicacoes", label: "Publicações", icon: Newspaper },
  { href: "/app/agenda", label: "Agenda", icon: CalendarDays },
  { href: "/app/board", label: "Board", icon: KanbanSquare },
  { href: "/app/processos", label: "Processos", icon: FolderOpen },
  { href: "/app/clientes", label: "Clientes", icon: Users },
  { href: "/app/financeiro", label: "Financeiro", icon: Wallet },
  { href: "/app/indicadores", label: "Indicadores", icon: ChartColumn },
  { href: "/app/calculadora", label: "Calculadora", icon: Calculator },
  { href: "/app/escritorio", label: "Escritório", icon: Building2 },
  { href: "/app/ajuda", label: "Ajuda", icon: LifeBuoy },
];

/** Itens do "+ Novo" (e do grupo Criar do Ctrl K). Cada um abre o formulário dentro do módulo. */
export const NEW_ITEMS: { label: string; href: string; icon: LucideIcon; keywords: string; grupo?: "agenda" | "mais" }[] = [
  { label: "Novo processo", href: "/app/processos?novo=1", icon: FilePlus2, keywords: "processo cnj cadastrar" },
  { label: "Lançar prazo", href: "/app/agenda?novo=prazo", icon: Hourglass, keywords: "prazo manual contar dobro" },
  { label: "Colar intimação", href: "/app/publicacoes?colar=1", icon: ClipboardPaste, keywords: "intimacao colar pje eproc esaj projudi domicilio pdf portal" },
  { label: "Nova audiência", href: "/app/agenda?novo=audiencia", icon: Gavel, keywords: "audiencia pericia agenda" },
  { label: "Novo compromisso", href: "/app/agenda?novo=compromisso", icon: CalendarDays, keywords: "reuniao compromisso agenda" },
  { label: "Novo cliente", href: "/app/clientes?novo=1", icon: UserPlus, keywords: "cliente cadastrar cpf cnpj" },
  { label: "Nova tarefa", href: "/app/board?tab=tarefas&novo=1", icon: ListTodo, keywords: "tarefa board fazer" },
  { label: "Novo atendimento ao cliente", href: "/app/agenda?novo=atendimento", icon: Handshake, keywords: "atendimento cliente consulta reuniao agenda", grupo: "agenda" },
  { label: "Nova diligência", href: "/app/agenda?novo=diligencia", icon: MapPin, keywords: "diligencia forum cartorio protocolo agenda", grupo: "agenda" },
  { label: "Cadastrar vários processos", href: "/app/processos?lote=1", icon: Files, keywords: "processos lote lista colar varios importar cnj", grupo: "mais" },
  { label: "Novo lançamento", href: "/app/financeiro?novo=1", icon: Receipt, keywords: "financeiro honorario receita despesa", grupo: "mais" },
];

/** Itens do "+ Novo" que levam ao Escritório (abaixo da linha). */
const EXTRA_NEW_ITEMS: { label: string; href: string; icon: LucideIcon }[] = [
  { label: "OAB monitorada", href: "/app/escritorio?parte=captura", icon: Newspaper },
  { label: "Convidar pessoa", href: "/app/escritorio?parte=equipe", icon: Users },
];

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** Mantém o Tab dentro do diálogo. */
function trapTab(e: ReactKeyboardEvent, root: HTMLElement | null) {
  if (e.key !== "Tab" || !root) return;
  const els = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (!els.length) return;
  const first = els[0], last = els[els.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/** Devolve o foco ao elemento que abriu o diálogo quando ele fecha. */
function useRestoreFocus(open: boolean) {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (open) last.current = document.activeElement;
    else if (last.current instanceof HTMLElement) { last.current.focus(); last.current = null; }
  }, [open]);
}

/* ======================================================================
 * Lateral + Primeiros passos
 * ====================================================================== */

/**
 * Passo de "Primeiros passos" (fonte: hoje/passos.ts). `cta` = rótulo do botão do passo pendente;
 * `acao = "instalar"` abre o painel "Receber os avisos no celular" na própria gaveta; `extra` = segundo link;
 * `aguardando` = motivo quando o passo ainda depende de algo chegar.
 */
export type StepItem = {
  key: string; label: string; hint: string; href: string; done: boolean;
  aguardando?: string | null; cta?: string; acao?: "instalar"; extra?: { label: string; href: string };
};
export type StepsData = { items: StepItem[]; hidden: boolean };
type StepsView = "lista" | "instalar";

/** Abre a gaveta de Primeiros passos já no painel "Receber os avisos no celular". */
export function openInstalar() {
  window.dispatchEvent(new CustomEvent(STEPS_EVENT, { detail: { view: "instalar" } }));
}

const fmtBadge = (n: number) => (n > 99 ? "99+" : String(n));

/** Lateral: as telas principais e "Avisos" (antes só pelo sino), logo antes de Ajuda. */
const SIDE_NAV = NAV.flatMap((n) => (n.href === "/app/ajuda" ? [{ href: "/app/notificacoes", label: "Avisos", icon: Bell }, n] : [n]));

const MOBILE_NAV_EVENT = "advogando:menu-mobile";

/** Botão do menu no celular (fica no cabeçalho; a gaveta é da SideNav). */
export function MobileNavButton({ pendentes = 0 }: { pendentes?: number }) {
  return (
    <button type="button" className="btn-ghost relative px-2.5 lg:hidden" aria-haspopup="dialog"
      aria-label={`Abrir menu${pendentes > 0 ? ` (${pendentes} ${pendentes === 1 ? "pendente" : "pendentes"})` : ""}`}
      onClick={() => window.dispatchEvent(new Event(MOBILE_NAV_EVENT))}>
      <Menu size={18} aria-hidden />
      {/* Mesmo desenho do selo do sino, em verde: são pendências (publicações novas e prazos a revisar), não avisos. */}
      {pendentes > 0 && <span className="app-pulso absolute -right-1 -top-1 min-w-4 rounded-full bg-brand px-1 [--app-aro:0_0_0_2px_var(--color-canvas)] text-center font-mono text-[10px] leading-4 font-semibold tabular-nums text-on-brand ring-2 ring-canvas" aria-hidden>{fmtBadge(pendentes)}</span>}
    </button>
  );
}

/** Estado da captura para o pé do menu (só textos prontos, montados no layout). */
export type SaudeCaptura = { quando: string; tom: "ok" | "warn" | "danger"; estado: string };

/** Rotas escondidas para a pessoa (ex.: "/app/financeiro" sem acesso ao financeiro). */
const visivel = (href: string, hidden: readonly string[]) => !hidden.some((h) => href === h || href.startsWith(`${h}?`) || href.startsWith(`${h}/`));

/** Abas preferidas da barra de baixo do celular (as mesmas da demonstração); o resto fica no "Mais" (a gaveta do menu). */
const ABAS_CELULAR = ["/app/hoje", "/app/publicacoes", "/app/agenda", "/app/processos"];

/**
 * Abas da barra de baixo para a pessoa: as preferidas que ela pode ver; se alguma estiver escondida,
 * a vaga vai para a próxima tela permitida do menu (mesmo filtro da lateral, `visivel`).
 */
function abasDoCelular(hidden: readonly string[]) {
  const permitidas = NAV.filter((n) => n.href !== "/app/ajuda" && visivel(n.href, hidden));
  const abas = permitidas.filter((n) => ABAS_CELULAR.includes(n.href));
  for (const n of permitidas) {
    if (abas.length >= ABAS_CELULAR.length) break;
    if (!abas.includes(n)) abas.push(n);
  }
  return abas;
}

export function SideNav({ badges, steps, hidden = [], saude = null, barraInferior = true }: { badges: Record<string, number>; steps?: StepsData | null; hidden?: string[]; saude?: SaudeCaptura | null; barraInferior?: boolean }) {
  const path = usePainelPath();
  const [open, setOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [stepsView, setStepsView] = useState<StepsView>("lista");
  const drawerRef = useRef<HTMLElement>(null);
  useEffect(() => setOpen(false), [path]);
  // Guarda o pedido de instalação do navegador (beforeinstallprompt) desde a primeira tela do app.
  useEffect(() => iniciarCapturaInstalacao(), []);
  useRestoreFocus(open);
  useEffect(() => {
    if (open) drawerRef.current?.querySelector<HTMLElement>("button, a")?.focus();
  }, [open]);
  useEffect(() => {
    const show = (e: Event) => {
      const v = (e as CustomEvent<{ view?: StepsView } | null>).detail?.view;
      setStepsView(v === "instalar" ? "instalar" : "lista");
      setStepsOpen(true);
    };
    const menu = () => setOpen(true);
    window.addEventListener(STEPS_EVENT, show);
    window.addEventListener(MOBILE_NAV_EVENT, menu);
    return () => { window.removeEventListener(STEPS_EVENT, show); window.removeEventListener(MOBILE_NAV_EVENT, menu); };
  }, []);
  useStepTracker(path, steps);
  // Teclado virtual aberto: a barra de baixo sai da frente (globals.css, [data-teclado]). Não dá para saber pelo foco
  // sozinho (o teclado pode ser fechado com o campo ainda em foco, e campo de data não abre teclado): compara a altura
  // visível com a maior já vista nesta largura. Girar o aparelho zera a referência.
  const [teclado, setTeclado] = useState(false);
  useEffect(() => {
    if (!barraInferior) return;
    const altura = () => { const v = window.visualViewport; return v ? v.height * v.scale : window.innerHeight; };
    const ref = { w: window.innerWidth, h: altura() };
    const medir = () => {
      const h = altura();
      if (window.innerWidth !== ref.w) { ref.w = window.innerWidth; ref.h = 0; }
      if (h > ref.h) ref.h = h;
      const el = document.activeElement;
      const digitando = el instanceof HTMLElement && (el.matches("input, textarea") || el.isContentEditable);
      setTeclado(digitando && ref.h - h > 150);
    };
    const vv = window.visualViewport;
    vv?.addEventListener("resize", medir);
    window.addEventListener("resize", medir);
    document.addEventListener("focusin", medir);
    document.addEventListener("focusout", medir);
    return () => {
      vv?.removeEventListener("resize", medir);
      window.removeEventListener("resize", medir);
      document.removeEventListener("focusin", medir);
      document.removeEventListener("focusout", medir);
    };
  }, [barraInferior]);

  // Ajuda fica separada, no rodapé da lateral.
  const navItem = ({ href, label, icon: Icon }: (typeof SIDE_NAV)[number]) => {
        const active = path.startsWith(href);
        const n = badges[href] ?? 0;
        // Ativo = folha (sheet) com sombra leve sobre o papel; inativo some no canvas.
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined} data-tour={`nav-${href}`}
            className={`group flex h-10 items-center gap-3 rounded-lg border px-3 text-ui transition-quick focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${active ? "border-line bg-sheet font-semibold text-ink shadow-sheet" : "border-transparent text-ink-2 hover:bg-sheet/70 hover:text-ink"}`}>
            <Icon size={18} strokeWidth={1.5} aria-hidden className={`shrink-0 ${active ? "text-brand-700" : "text-muted group-hover:text-ink"}`} />{label}
            {n > 0 ? (
              <span className={`app-pulso ml-auto min-w-5 rounded-full px-1.5 text-center font-mono text-[11px] font-medium leading-5 tabular-nums ${active ? "bg-brand-50 text-brand-700" : "bg-sunken text-ink-2"}`}>
                {fmtBadge(n)}<span className="sr-only">{n === 1 ? " pendente" : " pendentes"}</span>
              </span>
            ) : null}
          </Link>
        );
  };
  const links = (
    <>
      <nav className="space-y-0.5" aria-label="Principal">
        {SIDE_NAV.filter((n) => n.href !== "/app/ajuda" && visivel(n.href, hidden)).map(navItem)}
      </nav>
      <nav className="mt-auto space-y-0.5 border-t border-line pt-3" aria-label="Ajuda">
        {SIDE_NAV.filter((n) => n.href === "/app/ajuda").map(navItem)}
      </nav>
      {saude && (
        <Link href="/app/escritorio?parte=captura"
          className="-mt-2 flex min-h-10 items-start gap-2 rounded-lg px-3 py-2 text-caption text-muted transition-quick hover:bg-sheet/70 hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${saude.tom === "ok" ? "bg-brand" : saude.tom === "warn" ? "bg-warn" : "bg-danger"}`} aria-hidden />
          <span className="min-w-0">
            Publicações conferidas <span className="font-mono tabular-nums">{saude.quando}</span>
            <span className={`block ${saude.tom === "ok" ? "" : saude.tom === "warn" ? "font-semibold text-warn" : "font-semibold text-danger"}`}>{saude.estado}</span>
          </span>
        </Link>
      )}
    </>
  );
  // Barra de baixo (só abaixo de lg, onde a lateral vira gaveta). "Mais" abre a mesma gaveta do botão de menu do topo.
  const abas = abasDoCelular(hidden);
  const abaAtual = abas.find((a) => path.startsWith(a.href));
  const pendentesDoMais = Object.entries(badges).reduce((s, [href, n]) => (abas.some((a) => a.href === href) || !visivel(href, hidden) ? s : s + n), 0);
  const ABA = "relative flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-md text-[11px] font-medium leading-none transition-quick focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand max-[359px]:text-[10px]";
  const miolo = (rotulo: string, Icone: LucideIcon, ativo: boolean, n: number) => (
    <>
      <span className="relative">
        <Icone size={20} strokeWidth={ativo ? 1.9 : 1.5} aria-hidden />
        {n > 0 && (
          <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-brand px-1 text-center font-mono text-[10px] font-semibold leading-4 tabular-nums text-on-brand">
            {fmtBadge(n)}<span className="sr-only">{n === 1 ? " pendente" : " pendentes"}</span>
          </span>
        )}
      </span>
      <span className="max-w-full truncate px-0.5">{rotulo}</span>
    </>
  );
  const maisAtivo = open || !abaAtual;
  const barra = (
    <nav aria-label="Abas" data-teclado={teclado ? "" : undefined} className="barra-inferior fixed inset-x-0 bottom-0 z-30 border-t border-line bg-sheet pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] lg:hidden print:hidden">
      <div className="flex h-14 items-stretch px-1">
        {abas.map(({ href, label, icon }) => {
          const ativo = !open && abaAtual?.href === href;
          return (
            <Link key={href} href={href} aria-current={ativo ? "page" : undefined} className={`${ABA} ${ativo ? "text-brand-700" : "text-muted"}`}>
              {miolo(label, icon, ativo, badges[href] ?? 0)}
            </Link>
          );
        })}
        <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={`${ABA} ${maisAtivo ? "text-brand-700" : "text-muted"}`}>
          {miolo("Mais", Ellipsis, maisAtivo, pendentesDoMais)}
        </button>
      </div>
    </nav>
  );

  const pending = steps?.items.filter((s) => !s.done).length ?? 0;
  const card = steps && !steps.hidden && pending > 0 ? <StepsCard steps={steps} onOpen={() => { setStepsView("lista"); setStepsOpen(true); }} /> : null;

  return (
    <>
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-5 overflow-y-auto bg-canvas px-4 py-5 lg:flex">
        <Logo href="/app/hoje" size="sm" className="self-start px-2" />
        {card}
        {links}
      </aside>
      {barraInferior && barra}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu"
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); trapTab(e, drawerRef.current); }}>
          <div className="absolute inset-0 bg-scrim" onClick={() => setOpen(false)} />
          <aside ref={drawerRef} className="app-gaveta-esq absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col gap-5 overflow-y-auto overscroll-contain bg-canvas px-4 py-5 shadow-overlay">
            <div className="flex items-center justify-between px-2">
              <Logo href="/app/hoje" size="sm" />
              <button className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar menu" onClick={() => setOpen(false)}><X size={18} strokeWidth={1.5} /></button>
            </div>
            {card}
            {links}
          </aside>
        </div>
      )}
      {stepsOpen && (steps || stepsView === "instalar") && (
        <StepsDrawer steps={steps ?? null} view={stepsView} onView={setStepsView} onClose={() => setStepsOpen(false)} />
      )}
    </>
  );
}

/** Completa "ver um prazo contado" e "abrir a ficha de um processo" quando a pessoa visita essas telas. */
function useStepTracker(path: string, steps?: StepsData | null) {
  const sent = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!steps) return;
    const done = new Set(steps.items.filter((s) => s.done).map((s) => s.key));
    const id = "[0-9a-f-]{36}";
    let step: "ver_prazo" | "ficha" | null = null;
    if (new RegExp(`^/app/processos/${id}$`, "i").test(path)) step = "ficha";
    else if (new RegExp(`^/app/publicacoes/${id}$`, "i").test(path)) step = "ver_prazo";
    if (!step || done.has(step) || sent.current.has(step)) return;
    sent.current.add(step);
    markStepSeen(step).catch(() => sent.current.delete(step!));
  }, [path, steps]);
}

function StepsCard({ steps, onOpen }: { steps: StepsData; onOpen: () => void }) {
  const total = steps.items.length;
  const done = steps.items.filter((s) => s.done).length;
  const next = steps.items.find((s) => !s.done && !s.aguardando) ?? steps.items.find((s) => !s.done);
  return (
    <section className="card px-3.5 py-3" aria-label="Primeiros passos">
      <button type="button" onClick={onOpen} className="block w-full rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-overline text-ink-2">Primeiros passos</span>
          <span className="font-mono text-xs font-medium tabular-nums text-muted">{done} de {total}</span>
        </span>
        <span className="mt-2 block h-1 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={`${done} de ${total} passos feitos`}>
          <span className="block h-1 rounded-full bg-brand transition-settle" style={{ width: `${(done / total) * 100}%` }} />
        </span>
        {next && <span className="mt-2 line-clamp-2 block text-small text-ink"><span className="text-muted">Próximo:</span> {next.label}</span>}
        <span className="btn-link mt-1 inline-block text-small text-brand-700">Ver os passos</span>
      </button>
    </section>
  );
}

function StepsDrawer({ steps, view, onView, onClose }: {
  steps: StepsData | null; view: StepsView; onView: (v: StepsView) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const titleId = useId();
  const items = steps?.items ?? [];
  const total = items.length;
  const done = items.filter((s) => s.done).length;
  useRestoreFocus(true);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("button")?.focus(); }, [view]);
  const instalar = view === "instalar";
  return (
    <div className="fixed inset-0 z-50" onKeyDown={(e) => { if (e.key === "Escape") onClose(); trapTab(e, ref.current); }}>
      <div className="absolute inset-0 bg-scrim" onClick={onClose} />
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="app-gaveta-dir absolute inset-y-0 right-0 flex w-full max-w-[480px] flex-col gap-3 overflow-y-auto border-l border-line bg-canvas p-5 shadow-overlay">
        <div className="flex items-start justify-between gap-3">
          <div>
            {instalar
              ? (steps ? <button type="button" className="btn-link text-small text-muted" onClick={() => onView("lista")}>← Primeiros passos</button> : <p className="eyebrow">Celular</p>)
              : <p className="eyebrow"><span className="font-mono tabular-nums tracking-normal">{done} de {total}</span> passos feitos</p>}
            <h2 id={titleId} className="mt-1 text-title-2 text-ink">{instalar ? "Receba os avisos no celular" : "Primeiros passos"}</h2>
          </div>
          <button className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar" onClick={onClose}><X size={16} strokeWidth={1.5} /></button>
        </div>
        {instalar ? (
          <>
            <p className="font-voice text-[1.0625rem] leading-6">Instale o app no telefone e ligue os avisos: prazo e publicação nova chegam mesmo com ele fechado.</p>
            <InstalarApp className="btn-brand self-start" />
            <InstalarPainel onDone={onClose} />
          </>
        ) : steps ? (
          <>
            <p className="font-voice text-[1rem] leading-6">Cada passo se completa sozinho quando você faz a ação no app.</p>
            <div className="h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <div className="h-1.5 rounded-full bg-brand transition-settle" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
            </div>
            <ol className="space-y-1.5">
              {items.map((s, i) => (
                <li key={s.key} className={`card flex gap-3 px-3.5 ${s.done ? "items-center py-2 opacity-70" : "py-2.5"}`}>
                  <span className={`${s.done ? "" : "mt-0.5 "}grid size-6 shrink-0 place-items-center rounded-full font-mono text-xs font-medium ${s.done ? "bg-brand text-on-brand" : "border border-line-strong text-muted"}`} aria-hidden>
                    {s.done ? <Check size={14} /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-ui text-ink">{s.label}<span className="sr-only">{s.done ? " (feito)" : s.aguardando ? " (aguardando)" : " (a fazer)"}</span></p>
                    {/* Passo feito: só o título (a explicação já não ajuda e encompridava a lista) */}
                    {!s.done && <p className="mt-0.5 text-small leading-5 text-muted">{s.aguardando ?? s.hint}</p>}
                    {!s.done && !s.aguardando && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {s.acao === "instalar"
                          ? <button type="button" className="btn-ghost px-3 py-1 text-small" onClick={() => onView("instalar")}>{s.cta ?? "Ver como instalar"}</button>
                          : <Link href={s.href} onClick={onClose} className="btn-ghost px-3 py-1 text-small">{s.cta ?? "Fazer agora"}</Link>}
                        {s.extra && <Link href={s.extra.href} onClick={onClose} className="btn-link text-small">{s.extra.label}</Link>}
                      </div>
                    )}
                  </div>
                  <span className={`badge h-fit ${s.done ? "border-brand/30 bg-brand-50 text-brand-700" : "border-line bg-sunken text-muted"}`}>{s.done ? "Feito" : s.aguardando ? "Aguardando" : "A fazer"}</span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-ghost px-3 py-1.5 text-small" onClick={() => { onClose(); startTour(); }}><Compass size={15} aria-hidden />Visita de 1 minuto</button>
              <button type="button" className="btn-ghost px-3 py-1.5 text-small" disabled={pending}
                onClick={() => start(async () => {
                  setErr(null);
                  const r = await setStepsHidden(!steps.hidden);
                  if (!r.ok) setErr(r.error); else onClose();
                })}>
                {steps.hidden ? "Mostrar primeiros passos" : "Ocultar primeiros passos"}
              </button>
            </div>
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
            <p className="hint">Dá para abrir esta lista de novo pelo menu “?” do topo.</p>
          </>
        ) : null}
      </div>
    </div>
  );
}

/* ======================================================================
 * Faixa de saúde da captura
 * ====================================================================== */

export function CaptureStrip({ falhas, atrasadas }: { falhas: string[]; atrasadas: number }) {
  const path = usePainelPath();
  // Hoje e Escritório já mostram o estado completo da captura.
  if (path.startsWith("/app/hoje") || path.startsWith("/app/escritorio")) return null;
  if (!falhas.length && !atrasadas) return null;
  const txt = falhas.length
    ? `A última busca no DJEN falhou para ${falhas.length === 1 ? `a OAB ${falhas[0]}` : `${falhas.length} OABs`}. Tentamos de novo na próxima rodada.`
    : `A captura está atrasada para ${atrasadas === 1 ? "1 OAB" : `${atrasadas} OABs`}. Confira os horários da última busca.`;
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-warn/30 bg-warn-50 px-4 py-2 text-center text-small text-ink">
      <TriangleAlert size={14} className="shrink-0 text-warn" aria-hidden />
      <span>{txt}</span>
      <Link href="/app/escritorio?parte=captura" className="font-semibold underline underline-offset-2">Ver captura</Link>
    </div>
  );
}

/* ======================================================================
 * Sino
 * ====================================================================== */

export type NotifItem = { id: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };

export function NotificationBell({ items, unread }: { items: NotifItem[]; unread: number }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePainelPath();
  useDismiss(ref, path);
  const panelRef = useRef<HTMLDivElement>(null);
  useFitDetails(ref, panelRef);
  const [pending, start] = useTransition();
  const [readLocal, setReadLocal] = useState<Set<string>>(new Set());
  // Tempo relativo só depois de montar (evita diferença entre o HTML do servidor e o do navegador).
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); }, [items]);
  const close = () => { if (ref.current) ref.current.open = false; };
  const count = Math.max(0, unread - items.filter((n) => !n.read_at && readLocal.has(n.id)).length);
  return (
    <details ref={ref} className="relative" onKeyDown={(e) => { if (e.key === "Escape") { close(); ref.current?.querySelector("summary")?.focus(); } }}>
      <summary className="relative grid size-10 cursor-pointer list-none place-items-center rounded-lg text-ink-2 transition-quick hover:bg-sheet hover:text-ink hover:shadow-sheet focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden" aria-label={`Avisos${count ? ` (${count} não lidos)` : ""}`} title="Avisos">
        <Bell size={18} strokeWidth={1.5} aria-hidden />
        {count > 0 && <span className="app-pulso absolute right-0.5 top-0.5 min-w-4 rounded-full bg-danger px-1 [--app-aro:0_0_0_2px_var(--color-canvas)] [--app-pulso:var(--color-danger)] text-center font-mono text-[10px] leading-4 font-semibold tabular-nums text-on-danger ring-2 ring-canvas" aria-hidden>{fmtBadge(count)}</span>}
      </summary>
      <div ref={panelRef} className="card absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-1rem)] p-2 shadow-raised">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="eyebrow">Avisos</span>
          {count > 0 && (
            <button type="button" className="btn-link text-small" disabled={pending}
              onClick={() => start(async () => { const r = await markAllNotificationsRead(); if (r.ok) setReadLocal(new Set(items.map((n) => n.id))); })}>
              Marcar todos como lidos
            </button>
          )}
        </div>
        <ul className="max-h-[min(24rem,calc(100dvh-10rem))] overflow-y-auto">
          {items.map((n) => {
            const lido = !!n.read_at || readLocal.has(n.id);
            const onOpen = () => {
              close();
              if (!lido) { setReadLocal((s) => new Set(s).add(n.id)); markNotificationRead(n.id).catch(() => {}); }
            };
            const inner = (
              <>
                <span className="flex items-start gap-2">
                  {!lido && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className={`block text-ui ${lido ? "font-normal text-ink-2" : "text-ink"}`}>{n.title}{!lido && <span className="sr-only"> (não lido)</span>}</span>
                    {n.body && <span className="mt-0.5 line-clamp-2 block text-small text-muted">{n.body}</span>}
                  </span>
                  {now !== null && <span className="shrink-0 text-caption tabular-nums text-muted">{relTime(n.created_at, now)}</span>}
                </span>
              </>
            );
            return (
              <li key={n.id}>
                {n.link && n.link.startsWith("/")
                  ? <Link href={n.link} onClick={onOpen} className={`block rounded-lg px-2 py-2 hover:bg-sunken ${lido ? "opacity-70" : ""}`}>{inner}</Link>
                  : <button type="button" onClick={onOpen} className={`block w-full rounded-lg px-2 py-2 text-left hover:bg-sunken ${lido ? "opacity-70" : ""}`}>{inner}</button>}
              </li>
            );
          })}
          {!items.length && <li className="px-2 py-6 text-center text-small text-muted">Nenhum aviso. Prazos, publicações novas e respostas do suporte aparecem aqui.</li>}
        </ul>
        <div className="mt-1 flex items-center justify-between border-t border-line px-2 pt-2">
          <Link href="/app/notificacoes" onClick={close} className="btn-link text-small">Ver todos</Link>
          <Link href="/app/notificacoes?aba=preferencias" onClick={close} className="btn-link text-small font-medium text-muted">Preferências</Link>
        </div>
      </div>
    </details>
  );
}

/* ======================================================================
 * + Novo
 * ====================================================================== */

/** Menu "+ Novo". Abre também pela tecla N (evento NEW_MENU_EVENT). */
export function NewMenu({ hidden = [] }: { hidden?: string[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePainelPath();
  useDismiss(ref, path);
  const panelRef = useRef<HTMLDivElement>(null);
  useFitDetails(ref, panelRef);
  const close = () => { if (ref.current) ref.current.open = false; };
  const precarregar = usePrecarregar();
  const extras = EXTRA_NEW_ITEMS.filter((n) => visivel(n.href, hidden));
  useEffect(() => {
    const show = () => {
      if (!ref.current) return;
      ref.current.open = true;
      ref.current.querySelector<HTMLAnchorElement>("a")?.focus();
    };
    window.addEventListener(NEW_MENU_EVENT, show);
    return () => window.removeEventListener(NEW_MENU_EVENT, show);
  }, []);
  const onKey = (e: ReactKeyboardEvent<HTMLDetailsElement>) => {
    if (e.key === "Escape") { close(); ref.current?.querySelector("summary")?.focus(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(ref.current?.querySelectorAll<HTMLAnchorElement>("[data-menu-item]") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLAnchorElement);
    const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
    items[next].focus();
  };
  const item = "flex items-center gap-2.5 rounded-lg px-3 py-2 text-ui text-ink hover:bg-sunken focus:bg-sunken focus:outline-none";
  return (
    <details ref={ref} className="relative" onKeyDown={onKey}>
      <summary className="btn-ghost list-none px-3.5 [&::-webkit-details-marker]:hidden" title="Novo (N)" data-tour="novo"><Plus size={16} strokeWidth={1.75} aria-hidden /><span className="max-[380px]:sr-only">Novo</span></summary>
      <div ref={panelRef} className="card absolute right-0 z-40 mt-2 max-h-[calc(100dvh-5rem)] w-60 overflow-y-auto p-1.5 shadow-raised" role="menu" aria-label="Criar">
        {(() => {
          const lista = NEW_ITEMS.filter((n) => visivel(n.href, hidden));
          return lista.map(({ label, href, icon: Icon, grupo }, i) => {
            const antes = lista[i - 1]?.grupo;
            const cabeca = grupo !== antes && grupo
              ? <div role="presentation" className="mt-1 border-t border-line px-3 pb-1 pt-2 text-overline text-muted">{grupo === "agenda" ? "Outros na Agenda" : "Mais"}</div>
              : null;
            return (
              <div key={href} role="none">
                {cabeca}
                <Link href={href} onClick={close} onMouseEnter={() => precarregar(href)} onFocus={() => precarregar(href)} onTouchStart={() => precarregar(href)} role="menuitem" data-menu-item className={item}><Icon size={16} strokeWidth={1.5} aria-hidden className="text-muted" />{label}</Link>
              </div>
            );
          });
        })()}
        {extras.length > 0 && <div className="my-1 border-t border-line" />}
        {extras.map(({ label, href, icon: Icon }) => (
          <Link key={href} href={href} onClick={close} role="menuitem" data-menu-item className={item}><Icon size={16} strokeWidth={1.5} aria-hidden className="text-muted" />{label}</Link>
        ))}
      </div>
    </details>
  );
}

/* ======================================================================
 * Paleta Ctrl K
 * ====================================================================== */

type Cmd = {
  id: string;
  group: string;
  label: string;
  sub?: string;
  type?: string;
  href?: string;
  run?: () => void;
  icon?: LucideIcon;
  keywords?: string;
};

const RECENT_KEY = "adv-recentes";
type Recent = { type: string; label: string; sub: string; href: string };

function loadRecents(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? (v as Recent[]).filter((r) => r && typeof r.href === "string" && r.href.startsWith("/app/")).slice(0, 6) : [];
  } catch { return []; }
}
function saveRecent(r: Recent) {
  try {
    const list = [r, ...loadRecents().filter((x) => x.href !== r.href)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch { /* ok */ }
}

const GO_CMDS: Cmd[] = [
  ...NAV.map((n) => ({ id: `go-${n.href}`, group: "Ir para", label: n.label, href: n.href, icon: n.icon })),
  { id: "go-notif", group: "Ir para", label: "Avisos", href: "/app/notificacoes", icon: Bell, keywords: "notificacoes sino" },
  { id: "go-prefs", group: "Ir para", label: "Preferências de avisos", href: "/app/notificacoes?aba=preferencias", icon: Bell, keywords: "lembrete resumo celular aparelho push" },
  { id: "go-suporte", group: "Ir para", label: "Suporte", href: "/app/ajuda/suporte", icon: LifeBuoy, keywords: "chamado ticket ajuda contato" },
];
const CREATE_CMDS: Cmd[] = [
  ...NEW_ITEMS.map((n) => ({ id: `new-${n.href}`, group: n.grupo === "agenda" ? "Outros na Agenda" : n.grupo === "mais" ? "Mais" : "Criar", label: n.label, href: n.href, icon: n.icon, keywords: n.keywords })),
  { id: "new-ticket", group: "Mais", label: "Abrir chamado no suporte", href: "/app/ajuda/suporte?novo=1", icon: LifeBuoy, keywords: "suporte ajuda erro duvida" },
];
const ACTION_CMDS: Cmd[] = [
  { id: "act-atalhos", group: "Ajuda", label: "Atalhos de teclado", run: openShortcuts, icon: Keyboard, keywords: "teclado tecla" },
  { id: "act-tour", group: "Ajuda", label: "Visita de 1 minuto", run: startTour, icon: Compass, keywords: "tour tutorial" },
];

function matches(c: Cmd, terms: string[]) {
  const hay = normalizeBusca(`${c.label} ${c.keywords ?? ""}`);
  return terms.every((t) => hay.includes(t));
}

const TYPE_ICON: Record<string, LucideIcon> = { Processo: FolderOpen, Cliente: Users, "Publicação": Newspaper };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Referência da visão rápida (?abrir=) de um resultado, quando o tipo tem gaveta:
 * processo (gaveta do shell, abre em qualquer tela) e publicação (visão rápida do Hoje e da Agenda).
 */
function quickRef(c: Cmd | undefined): string | null {
  if (!c?.href) return null;
  if (c.type === "Processo") {
    const m = /^\/app\/processos\/([^/?#]+)$/.exec(c.href);
    return m && UUID_RE.test(m[1]) ? `processo-${m[1].toLowerCase()}` : null;
  }
  if (c.type !== "Publicação") return null;
  const m = /^\/app\/publicacoes\/([^/?#]+)$/.exec(c.href);
  return m && UUID_RE.test(m[1]) ? `pub:${m[1].toLowerCase()}` : null;
}

/**
 * Onde abrir a gaveta: a do processo abre na própria tela (está no shell); a de publicação,
 * na própria tela se ela tiver visão rápida (Hoje, Agenda), senão no Hoje.
 */
function quickHref(ref: string): string {
  const path = caminhoInterno(window.location.pathname);
  const temGaveta = ref.startsWith("processo") || path === "/app/hoje" || path === "/app/agenda";
  const sp = new URLSearchParams(temGaveta ? window.location.search : "");
  sp.delete("abrir");
  sp.set("abrir", ref);
  return `${temGaveta ? path : "/app/hoje"}?${sp.toString()}`;
}

/** Busca global e comandos (Ctrl/Cmd + K). */
export function CommandPalette({ hidden = [] }: { hidden?: string[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PaletteItem[]>([]);
  const [loading, setLoading] = useState(false);
  /** CNJ completo colado: resultado da checagem no banco, do termo a que pertence (null = ainda não checou). */
  const [cnjStatus, setCnjStatus] = useState<{ term: string; ok: boolean; existe: boolean } | null>(null);
  const [active, setActive] = useState(0);
  const [recents, setRecents] = useState<Recent[]>([]);
  const router = useRouter();
  const listId = useId();
  const reqId = useRef(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useRestoreFocus(open);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(PALETTE_EVENT, onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(PALETTE_EVENT, onOpen); };
  }, []);

  useEffect(() => {
    if (open) { setRecents(loadRecents()); setActive(0); requestAnimationFrame(() => inputRef.current?.focus()); }
    else { setQ(""); setResults([]); setLoading(false); setCnjStatus(null); }
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (!buscaValida(term)) { setResults([]); setLoading(false); setCnjStatus(null); reqId.current++; return; }
    setLoading(true);
    const id = ++reqId.current;
    const cnj = cnjDigits(term);
    const checaCnj = cnj.length === 20 && term.replace(/[\d\s.\-/]/g, "").length === 0;
    const t = setTimeout(async () => {
      const [r, st] = await Promise.all([
        paletteSearchV2(term).catch(() => [] as PaletteItem[]),
        checaCnj ? processoJaCadastrado(cnj).catch(() => ({ ok: false, existe: false })) : Promise.resolve(null),
      ]);
      if (id !== reqId.current) return; // resposta velha
      setResults(r);
      setCnjStatus(st ? { term, ...st } : null);
      setLoading(false);
    }, 220);
    return () => clearTimeout(t);
  }, [q]);

  const hiddenKey = hidden.join("|");
  const items: Cmd[] = useMemo(() => {
    const esconder = hiddenKey ? hiddenKey.split("|") : [];
    const ok = (c: Cmd) => !c.href || visivel(c.href, esconder);
    const create = CREATE_CMDS.filter(ok), go = GO_CMDS.filter(ok);
    const terms = normalizeBusca(q).split(/\s+/).filter(Boolean);
    if (!terms.length) {
      return [
        ...recents.map((r, i) => ({ id: `rec-${i}`, group: "Recentes", label: r.label, sub: r.sub, type: r.type, href: r.href, icon: Clock })),
        ...create,
        ...go,
        ...ACTION_CMDS,
      ];
    }
    const cmds = [...create, ...go, ...ACTION_CMDS].filter((c) => matches(c, terms)).slice(0, 6).map((c) => ({ ...c, group: "Comandos" }));
    const found: Cmd[] = results.map((r, i) => ({ id: `res-${i}-${r.href}`, group: r.type === "Processo" ? "Processos" : r.type === "Cliente" ? "Clientes" : "Publicações", label: r.label, sub: r.sub, type: r.type, href: r.href, icon: TYPE_ICON[r.type] }));
    // Número CNJ completo colado que não bate com nenhum processo: oferece o cadastro já com o número.
    const cnj = cnjDigits(q);
    const soCnj = cnj.length === 20 && q.replace(/[\d\s.\-/]/g, "").length === 0;
    // Só oferece quando a checagem no banco é deste mesmo termo, deu certo e não achou o número
    // (falha ou busca atrasada = não oferece; evita cadastro duplicado).
    const checado = cnjStatus !== null && cnjStatus.term === q.trim() && cnjStatus.ok && !cnjStatus.existe;
    // O rótulo do processo agora é "Autora x Ré"; o número vem no rótulo (sem partes) ou no começo da linha de baixo.
    const jaTem = results.some((r) => r.type === "Processo" && (cnjDigits(r.label) === cnj || cnjDigits((r.sub ?? "").split(" · ")[0]) === cnj));
    const cadastrar: Cmd[] = soCnj && checado && !loading && !jaTem && visivel("/app/processos?novo=1", esconder)
      ? [{ id: "new-cnj", group: "Processos", label: "Cadastrar este processo", sub: maskCNJ(cnj), href: `/app/processos?novo=1&numero=${cnj}`, icon: FilePlus2 }]
      : [];
    const arts: Cmd[] = searchArticles(q, 3).map((a) => ({ id: `art-${a.id}`, group: "Ajuda", label: a.title, sub: a.summary, href: `/app/ajuda#${a.id}`, icon: BookOpen }));
    return [...cadastrar, ...cmds, ...found, ...arts];
  }, [q, results, recents, hiddenKey, loading, cnjStatus]);

  useEffect(() => { setActive((a) => (a >= items.length ? 0 : a)); }, [items.length]);
  // A opção destacada (seta ou mouse) já vai carregando: o clique abre sem esperar a tela inteira.
  const precarregar = usePrecarregar();
  const hrefAtivo = open ? items[active]?.href : undefined;
  useEffect(() => {
    if (!hrefAtivo) return;
    const t = setTimeout(() => precarregar(hrefAtivo), 120);
    return () => clearTimeout(t);
  }, [hrefAtivo, precarregar]);
  useEffect(() => {
    document.getElementById(`${listId}-opt-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const choose = (c: Cmd | undefined, rapida = false) => {
    if (!c) return;
    setOpen(false);
    if (c.type && c.href && (c.type === "Processo" || c.type === "Cliente" || c.type === "Publicação")) saveRecent({ type: c.type, label: c.label, sub: c.sub ?? "", href: c.href });
    if (c.run) { c.run(); return; }
    if (!c.href) return;
    // Shift+Enter: abre na visão rápida (gaveta) quando o tipo tem uma
    const ref = rapida ? quickRef(c) : null;
    if (ref) { router.push(quickHref(ref), { scroll: false }); return; }
    const [p, hash] = c.href.split("#");
    // Mesma página com âncora: troca só o hash (dispara hashchange e abre o artigo).
    if (hash && p === caminhoInterno(window.location.pathname)) window.location.hash = hash;
    else router.push(c.href);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (items.length ? (a + 1) % items.length : 0)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (items.length ? (a - 1 + items.length) % items.length : 0)); }
    else if (e.key === "PageDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 5)); }
    else if (e.key === "PageUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 5)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(items[active], e.shiftKey); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
  };

  const term = q.trim();
  const status = buscaValida(term) && loading
    ? "Buscando…"
    : term && !items.length
      ? "Nada encontrado."
      : term ? `${items.length} ${items.length === 1 ? "resultado" : "resultados"}. Use as setas para escolher.` : "";

  let lastGroup = "";
  return (
    <>
      <button onClick={() => setOpen(true)} aria-haspopup="dialog" data-tour="busca"
        className="hidden h-11 w-full min-w-0 max-w-[36rem] items-center gap-2.5 rounded-lg border border-line bg-sheet px-3.5 text-left text-body text-muted shadow-sheet transition-quick hover:border-line-strong/50 hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:flex">
        <Search size={17} strokeWidth={1.5} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">Buscar processo, cliente, publicação ou comando…</span>
        <kbd className="hidden shrink-0 rounded-md lg:inline border border-line bg-canvas px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 text-muted">Ctrl K</kbd>
      </button>
      <button onClick={() => setOpen(true)} className="btn-ghost shrink-0 px-2.5 md:hidden" aria-label="Buscar ou criar" aria-haspopup="dialog"><Search size={16} strokeWidth={1.5} /></button>
      {open && createPortal(
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-scrim p-4 pt-3 sm:pt-[10dvh]" onClick={() => setOpen(false)}>
          <div ref={dialogRef} className="app-pop card flex max-h-[75dvh] w-full max-w-[640px] flex-col p-2 shadow-overlay" onClick={(e) => e.stopPropagation()}
            role="dialog" aria-modal="true" aria-label="Buscar ou criar"
            onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); } trapTab(e, dialogRef.current); }}>
            <div className="flex items-center gap-2 px-2">
              <Search size={17} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
              <input ref={inputRef} className="input border-0 px-1 text-base focus:ring-0"
                placeholder="Número do processo, parte, cliente, publicação ou comando"
                role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
                aria-activedescendant={items[active] ? `${listId}-opt-${active}` : undefined}
                value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKeyDown} />
              {loading && <span className="shrink-0 text-caption text-muted" aria-hidden>Buscando…</span>}
              <button type="button" className="btn-ghost size-11 shrink-0 p-0 md:hidden" aria-label="Fechar a busca" onClick={() => setOpen(false)}><X size={18} strokeWidth={1.5} aria-hidden /></button>
            </div>
            <p className="sr-only" aria-live="polite" role="status">{status}</p>
            <ul id={listId} role="listbox" aria-label="Resultados" className="mt-1 overflow-y-auto">
              {items.map((c, i) => {
                const header = c.group !== lastGroup ? c.group : null;
                lastGroup = c.group;
                const Icon = c.icon ?? Circle;
                return (
                  <li key={c.id} role="presentation">
                    {header && <p className="eyebrow px-3 pb-1 pt-3" role="presentation">{header}</p>}
                    <div id={`${listId}-opt-${i}`} role="option" aria-selected={i === active}
                      onMouseMove={() => setActive(i)} onClick={(e) => choose(c, e.shiftKey)}
                      className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 sm:min-h-0 sm:py-2 ${i === active ? "bg-sunken" : ""}`}>
                      <Icon size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
                      {/* No telefone, rótulo e detalhe (partes, número) ficam um embaixo do outro; a partir de sm, lado a lado. */}
                      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-5">
                        <span className="min-w-0 truncate text-ui text-ink sm:flex-1">{c.label}</span>
                        {c.sub && <span className="min-w-0 truncate text-small text-muted sm:max-w-[45%] sm:shrink-0">{c.sub}</span>}
                      </span>
                      {i === active && quickRef(c) && <span className="hidden shrink-0 text-caption text-muted sm:inline">Shift Enter: gaveta</span>}
                    </div>
                  </li>
                );
              })}
              {buscaValida(term) && !loading && !items.length && (
                <li role="presentation" className="px-3 py-8 text-center text-body text-muted">
                  Nada encontrado para “{term}”. Tente o número do processo só com dígitos ou parte do nome.
                </li>
              )}
              {dicaBuscaCurta(term) && <li role="presentation" className="px-3 py-3 text-small text-muted">{dicaBuscaCurta(term)}</li>}
            </ul>
            <p className="hint hidden flex-wrap gap-x-3 border-t border-line px-3 pt-2 md:flex">
              <span><kbd className="mono">↑</kbd> <kbd className="mono">↓</kbd> escolher</span>
              <span><kbd className="mono">Enter</kbd> abrir</span>
              <span className={quickRef(items[active]) ? "text-ink-2" : undefined}><kbd className="mono">Shift Enter</kbd> visão rápida (processos e publicações)</span>
              <span><kbd className="mono">Esc</kbd> fechar</span>
            </p>
          </div>
        </div>
      , document.body)}
    </>
  );
}

/** Nome antigo, mantido para quem ainda importa. */
export const CommandSearch = CommandPalette;
