"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter, usePainelPath } from "@/lib/nav-painel";
import { X } from "lucide-react";
import { useHotkeys, SHORTCUTS_EVENT, NEW_MENU_EVENT, type Hotkey } from "@/lib/use-hotkeys";

/** G + letra → página. Uma lista só, usada pelo teclado e pelo modal. */
export const GO_TO: [string, string, string][] = [
  ["h", "/app/hoje", "Hoje"],
  ["i", "/app/publicacoes", "Publicações"],
  ["a", "/app/agenda", "Agenda"],
  ["b", "/app/board", "Board"],
  ["p", "/app/processos", "Processos"],
  ["c", "/app/clientes", "Clientes"],
  ["f", "/app/financeiro", "Financeiro"],
  ["e", "/app/escritorio", "Escritório"],
  ["n", "/app/notificacoes", "Avisos"],
  ["s", "/app/ajuda/suporte", "Suporte"],
];
/** Letras antigas que seguem valendo (não aparecem no modal): G R = Processos. */
const GO_TO_ALIASES: [string, string][] = [["r", "/app/processos"]];

const GERAIS: [string[], string][] = [
  [["Ctrl", "K"], "Buscar ou criar (processo, cliente, texto, comando)"],
  [["Shift", "Enter"], "Na busca: abrir processo ou publicação na visão rápida"],
  [["N"], "Criar (abre o menu + Novo)"],
  [["?"], "Mostrar esta lista"],
  [["Esc"], "Fechar janela ou menu"],
];

/**
 * Atalhos de cada tela. Só entra aqui o que está registrado no código da tela:
 *  - Publicações: publicacoes/_components/pub-hotkeys.tsx
 *  - Visão rápida (Hoje e Agenda): agenda/quick-view-client.tsx (Esc, j/k, setas) e components/app/quick-view-actions.tsx (c, l, t)
 *  - Board: board/drawer.tsx e board/new-task-form.tsx
 *  - Processos: processos/novo-form.tsx
 *  - Chamado do suporte: ajuda/suporte/form.tsx (ReplyForm)
 */
const PUBLICACOES: [string[], string][] = [
  [["J"], "Próxima publicação (ou seta para baixo)"],
  [["K"], "Publicação anterior (ou seta para cima)"],
  [["Enter"], "Abrir a publicação"],
  [["Esc"], "Voltar à lista"],
  [["C"], "Ir para Confirmar prazo (vencido: Já foi cumprido)"],
  [["A"], "Lida, sem providência (pede confirmação)"],
  [["L"], "Marcar como lida e seguir"],
  [["U"], "Marcar como não lida"],
  [["/"], "Buscar na caixa"],
];

const VISAO_RAPIDA: [string[], string][] = [
  [["J"], "Próximo item (ou seta para baixo)"],
  [["K"], "Item anterior (ou seta para cima)"],
  [["C"], "Confirmar o prazo aberto"],
  [["L"], "Publicação: lida, sem providência"],
  [["T"], "Criar tarefa do item aberto"],
  [["Esc"], "Fechar a visão rápida"],
];

/** Publicações com "Atalhos de uma letra" desligado. */
const PUBLICACOES_SEM_LETRAS: [string[], string][] = [
  [["↓"], "Próxima publicação"],
  [["↑"], "Publicação anterior"],
  [["Enter"], "Abrir a publicação"],
  [["Esc"], "Voltar à lista"],
];

/** Visão rápida com "Atalhos de uma letra" desligado (Escritório › Preferências). */
const VISAO_RAPIDA_SEM_LETRAS: [string[], string][] = [
  [["Alt", "↓"], "Próximo item"],
  [["Alt", "↑"], "Item anterior"],
  [["Esc"], "Fechar a visão rápida"],
];

const BOARD: [string[], string][] = [
  [["Esc"], "Fechar o cartão aberto"],
  [["Esc"], "Fechar o formulário de nova tarefa"],
  [["Enter"], "No campo “Criar etiqueta”: adicionar a etiqueta"],
];

const PROCESSOS: [string[], string][] = [
  [["Enter"], "No cadastro, campo de parte: adicionar a parte"],
];

const SUPORTE: [string[], string][] = [
  [["Ctrl", "Enter"], "Enviar a resposta do chamado"],
];

/** Atalhos da tela atual (título + lista). null = a tela não tem atalhos próprios. */
function nestaTela(path: string): { nome: string; nota?: string; lista: [string[], string][] } | null {
  if (path.startsWith("/app/publicacoes")) return { nome: "Publicações", lista: PUBLICACOES };
  if (path.startsWith("/app/hoje")) return { nome: "Hoje", nota: "Com a visão rápida aberta (clique num prazo ou numa publicação).", lista: VISAO_RAPIDA };
  if (path.startsWith("/app/agenda")) return { nome: "Agenda", nota: "Com a visão rápida aberta (clique num item da agenda).", lista: VISAO_RAPIDA };
  if (path.startsWith("/app/board")) return { nome: "Board", lista: BOARD };
  if (path.startsWith("/app/processos")) return { nome: "Processos", lista: PROCESSOS };
  if (/^\/app\/ajuda\/suporte(\/|$)/.test(path)) return { nome: "Conversa com o suporte", lista: SUPORTE };
  return null;
}

function Kbd({ k }: { k: string }) {
  return <kbd className="mono inline-grid min-w-6 place-items-center rounded-sm border border-line bg-sunken px-1.5 py-0.5 text-xs font-medium text-ink">{k}</kbd>;
}

/**
 * Registra os atalhos globais do app (?, G + letra, N) e mostra o modal com a lista.
 * Não age quando o foco está num campo de texto.
 * `enabled = false` (Escritório › Preferências › "Atalhos de uma letra" desligado) desliga as teclas;
 * o modal continua abrindo pelo menu "?" e o Ctrl K continua valendo.
 */
export function ShortcutsDialog({ enabled = true, hidden = [] }: { enabled?: boolean; hidden?: string[] }) {
  const [open, setOpen] = useState(false);
  const goTo = GO_TO.filter(([, href]) => !hidden.includes(href));
  const router = useRouter();
  const path = usePainelPath();
  const telaBase = nestaTela(path ?? "");
  // Com os atalhos de uma letra desligados, as telas só aceitam as teclas que não são letras:
  // somem J, K, C, L, T da visão rápida e J, K, A, U, C, / das Publicações.
  const tela = telaBase && !enabled && (telaBase.lista === VISAO_RAPIDA || telaBase.lista === PUBLICACOES)
    ? { ...telaBase, lista: telaBase.lista === VISAO_RAPIDA ? VISAO_RAPIDA_SEM_LETRAS : PUBLICACOES_SEM_LETRAS }
    : telaBase;
  const closeRef = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(SHORTCUTS_EVENT, show);
    return () => window.removeEventListener(SHORTCUTS_EVENT, show);
  }, []);

  useEffect(() => {
    if (open) {
      lastFocus.current = document.activeElement;
      closeRef.current?.focus();
    } else if (lastFocus.current instanceof HTMLElement) {
      lastFocus.current.focus();
      lastFocus.current = null;
    }
  }, [open]);

  const letras: Hotkey[] = enabled
    ? [
        { keys: "?", handler: () => setOpen((o) => !o) },
        { keys: "n", handler: () => { setOpen(false); window.dispatchEvent(new Event(NEW_MENU_EVENT)); } },
        ...[...goTo.map(([k, href]) => [k, href] as const), ...GO_TO_ALIASES.filter(([, href]) => !hidden.includes(href))]
          .map(([k, href]) => ({ keys: `g ${k}`, handler: () => { setOpen(false); router.push(href); } })),
      ]
    : [];
  const bindings: Hotkey[] = [
    ...letras,
    ...(open ? [{ keys: "Escape", handler: () => setOpen(false), allowInInputs: true }] : []),
  ];
  useHotkeys(bindings);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-scrim p-4 pt-[10vh]" onClick={() => setOpen(false)}>
      <div className="card w-full max-w-[640px] p-6 shadow-overlay" role="dialog" aria-modal="true" aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Tab") { e.preventDefault(); closeRef.current?.focus(); } }}>
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="text-heading text-ink">Atalhos de teclado</h2>
          <button ref={closeRef} className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar" onClick={() => setOpen(false)}><X size={16} /></button>
        </div>
        <p className="hint">
          {enabled
            ? "Funcionam em qualquer tela, fora dos campos de texto. Os atalhos de uma letra podem ser desligados em Escritório › Preferências."
            : "As teclas de uma letra estão desligadas. Ligue em Escritório › Preferências. O Ctrl K continua valendo."}
        </p>
        <div className="mt-4 grid gap-6 sm:grid-cols-2">
          <section>
            <h3 className="eyebrow mb-2">Em todo lugar</h3>
            <ul className="space-y-2 text-small text-ink-2">
              {GERAIS.map(([keys, label]) => (
                <li key={label} className="flex items-center justify-between gap-3">
                  <span>{label}</span>
                  <span className="flex shrink-0 gap-1">{keys.map((k) => <Kbd key={k} k={k} />)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="eyebrow mb-2">Ir para</h3>
            <ul className="space-y-2 text-small text-ink-2">
              {goTo.map(([k, , label]) => (
                <li key={k} className="flex items-center justify-between gap-3">
                  <span>{label}</span>
                  <span className="flex shrink-0 items-center gap-1"><Kbd k="G" /><span className="text-caption text-muted">depois</span><Kbd k={k.toUpperCase()} /></span>
                </li>
              ))}
            </ul>
          </section>
          <section className="sm:col-span-2">
            <h3 className="eyebrow mb-2">Nesta tela{tela ? ` · ${tela.nome}` : ""}</h3>
            {tela ? (
              <>
                {tela.nota && <p className="hint mb-2 mt-0">{tela.nota}</p>}
                <ul className="grid gap-2 text-small text-ink-2 sm:grid-cols-2 sm:gap-x-6">
                  {tela.lista.map(([keys, label]) => (
                    <li key={label} className="flex items-center justify-between gap-3">
                      <span>{label}</span>
                      <span className="flex shrink-0 gap-1">{keys.map((k) => <Kbd key={k} k={k} />)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-small text-muted">Esta tela não tem atalhos próprios. Os de cima valem aqui.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
