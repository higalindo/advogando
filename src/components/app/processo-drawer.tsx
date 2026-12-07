"use client";
/**
 * Gaveta rápida do processo, em qualquer tela: abre com `?abrir=processo-<id>` (ou `processo:<id>`),
 * por exemplo pelo Shift+Enter num processo da busca (Ctrl K). Fica no shell (layout), então não depende
 * da tela ter visão rápida própria. Os dados vêm de processoRapido (_actions/paleta.ts), já filtrados
 * pelo escritório e pelas permissões. Esc fecha; Tab fica dentro da gaveta; "t" cria tarefa (atalhos ligados).
 */
import Link from "@/components/link";
import { useSearchParams } from "next/navigation";
import { useRouter, usePainelPath } from "@/lib/nav-painel";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import { processoRapido, type ProcessoRapido } from "@/app/app/_actions/paleta";
import { QuickTaskButton, QuickViewKeys } from "@/components/app/quick-view-actions";

const REF_RE = /^processo[:-]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const dmy = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
const quando = (ts: string, diaInteiro: boolean) => new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit", month: "2-digit", year: "numeric", ...(diaInteiro ? {} : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const }), timeZone: "America/Sao_Paulo",
}).format(new Date(ts));

/** id do processo pedido em `?abrir=`, ou null. */
export function processoDoAbrir(v: string | null | undefined): string | null {
  const m = REF_RE.exec(v ?? "");
  return m ? m[1].toLowerCase() : null;
}

export function ProcessoDrawer() {
  const sp = useSearchParams();
  const path = usePainelPath();
  const router = useRouter();
  const abrir = sp.get("abrir");
  const id = processoDoAbrir(abrir);
  const [dados, setDados] = useState<{ id: string; r: ProcessoRapido | { ok: false; error: string } } | null>(null);

  const fecharHref = useCallback(() => {
    const p = new URLSearchParams(sp.toString());
    p.delete("abrir");
    const s = p.toString();
    return s ? `${path}?${s}` : path;
  }, [sp, path]);

  useEffect(() => {
    if (!id) { setDados(null); return; }
    let vivo = true;
    processoRapido(id)
      .then((r) => { if (vivo) setDados({ id, r }); })
      .catch(() => { if (vivo) setDados({ id, r: { ok: false, error: "Não foi possível abrir o processo agora." } }); });
    return () => { vivo = false; };
  }, [id]);

  if (!id) return null;
  const atual = dados && dados.id === id ? dados.r : null;
  // Links de prazo e compromisso: na própria tela se ela tiver visão rápida (Hoje, Agenda); senão no Hoje.
  const gaveta = (ref: string) => {
    const temGaveta = path === "/app/hoje" || path === "/app/agenda";
    const p = new URLSearchParams(temGaveta ? sp.toString() : "");
    p.set("abrir", ref);
    return `${temGaveta ? path : "/app/hoje"}?${p.toString()}`;
  };
  return <Gaveta fechar={() => router.push(fecharHref(), { scroll: false })} dados={atual} gaveta={gaveta} />;
}

function Gaveta({ fechar, dados, gaveta }: { fechar: () => void; dados: ProcessoRapido | { ok: false; error: string } | null; gaveta: (ref: string) => string }) {
  const panel = useRef<HTMLDivElement>(null);
  const fecharRef = useRef(fechar);
  fecharRef.current = fechar;

  useEffect(() => {
    const opener = document.activeElement;
    panel.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      // Com outro diálogo por cima (ex.: Criar tarefa), ele cuida do Esc e do Tab.
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"]');
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      if (e.key === "Escape") { e.preventDefault(); fecharRef.current(); return; }
      if (e.key === "Tab" && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      if (opener instanceof HTMLElement && document.contains(opener)) opener.focus();
    };
  }, []);

  const ok = dados && dados.ok ? dados : null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-scrim" onClick={fechar} aria-hidden />
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="qv-title" aria-busy={!dados || undefined}
        className="app-gaveta-dir relative flex h-full w-full max-w-xl flex-col border-l border-line bg-sheet shadow-overlay outline-none">
        <div className="flex items-center gap-2 border-b border-line px-6 py-4">
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Processo</p>
            <h2 id="qv-title" className="mt-0.5 truncate text-title-2 text-ink">{ok ? ok.titulo : dados ? "Não encontrado" : "Carregando…"}</h2>
            {ok?.numero && ok.numero !== ok.titulo && <p className="mt-0.5 text-data text-muted">{ok.numero}</p>}
          </div>
          {ok && <Link href={`/app/processos/${ok.id}`} className="btn-ghost px-3 py-1.5 text-small"><ExternalLink size={14} aria-hidden />Abrir completo</Link>}
          <button type="button" className="btn-ghost size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar (Esc)" onClick={fechar}><X size={16} /></button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {!dados ? (
            <div className="animate-pulse space-y-3" aria-hidden>
              {[80, 65, 72, 50].map((w) => <div key={w} className="h-3 rounded-sm bg-sunken" style={{ width: `${w}%` }} />)}
            </div>
          ) : !ok ? (
            <p className="text-body text-muted">{"error" in dados ? dados.error : "Processo não encontrado."}</p>
          ) : (
            <Corpo p={ok} gaveta={gaveta} />
          )}
        </div>
        {ok && (
          <div className="flex flex-wrap items-start gap-2 border-t border-line px-6 py-4">
            {ok.membros && (
              <QuickTaskButton origem={`processo:${ok.id}`} tituloSugerido="" membros={ok.membros} eu={ok.eu} processId={ok.id}
                descricao={`Ligada ao processo ${ok.numero ?? ok.titulo}.`} />
            )}
            {ok.numero && <CopiarBotao texto={ok.numero} rotulo="Copiar número" />}
            <QuickViewKeys enabled={ok.atalhos} />
          </div>
        )}
      </div>
    </div>
  );
}

function Corpo({ p, gaveta }: { p: ProcessoRapido; gaveta: (ref: string) => string }) {
  const linha = (dt: string, dd: ReactNode) => <><dt className="text-muted">{dt}</dt><dd className="min-w-0 text-ink">{dd}</dd></>;
  return (
    <div className="space-y-6 text-small text-ink-2">
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 rounded-2xl border border-line bg-sunken p-5">
        {linha("Número", p.numero ? <span className="flex flex-wrap items-center gap-2"><span className="text-data">{p.numero}</span><CopiarBotao texto={p.numero} rotulo="Copiar" pequeno /></span> : "—")}
        {linha("Tribunal", [p.tribunal, p.vara].filter(Boolean).join(" · ") || "—")}
        {linha("Fase", p.fase ?? "—")}
        {linha("Área", p.area ?? "—")}
        {linha("Responsável", p.responsavel ?? "Sem responsável")}
        {p.cliente !== undefined && linha("Cliente", p.cliente ? <Link href={`/app/clientes/${p.cliente.id}`} className="btn-link text-small">{p.cliente.nome}</Link> : "—")}
        {p.status && p.status !== "ativo" && linha("Situação", p.status === "arquivado" ? "Arquivado" : p.status === "suspenso" ? "Suspenso" : p.status)}
      </dl>

      <section aria-labelledby="pd-prazos">
        <h3 id="pd-prazos" className="eyebrow mb-1.5">Próximos prazos</h3>
        {p.prazos.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {p.prazos.map((d) => (
              <li key={d.id}>
                <Link href={gaveta(`prazo:${d.id}`)} scroll={false} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-sunken/60">
                  <span className="min-w-0 truncate text-ink">{d.titulo}</span>
                  <span className="shrink-0 text-caption text-muted">{d.status === "sugerido" ? "a confirmar · " : ""}<span className="font-mono tabular-nums">{dmy(d.fim)}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-muted">Nenhum prazo aberto.</p>}
      </section>

      <section aria-labelledby="pd-comp">
        <h3 id="pd-comp" className="eyebrow mb-1.5">Próximo compromisso</h3>
        {p.compromisso ? (
          <Link href={gaveta(`evento:${p.compromisso.id}`)} scroll={false} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 hover:bg-sunken/60">
            <span className="min-w-0 truncate text-ink">{p.compromisso.titulo}</span>
            <span className="shrink-0 font-mono text-caption tabular-nums text-muted">{quando(p.compromisso.inicio, p.compromisso.diaInteiro)}</span>
          </Link>
        ) : <p className="text-muted">Nenhum compromisso marcado.</p>}
      </section>

      <section aria-labelledby="pd-notas">
        <h3 id="pd-notas" className="eyebrow mb-1.5">Últimas anotações</h3>
        {p.anotacoes ? <p className="whitespace-pre-line rounded-lg bg-sunken px-3 py-2 text-ink-2">{p.anotacoes}</p> : <p className="text-muted">Nenhuma anotação ainda.</p>}
      </section>

      {p.publicacoesAbertas !== null && (
        <p className="text-ink-2">
          Publicações abertas: <span className="font-mono font-semibold tabular-nums text-ink">{p.publicacoesAbertas}</span>
          {p.publicacoesAbertas > 0 && <> · <Link href={`/app/processos/${p.id}`} className="btn-link text-small">ver na ficha</Link></>}
        </p>
      )}
    </div>
  );
}

function CopiarBotao({ texto, rotulo, pequeno = false }: { texto: string; rotulo: string; pequeno?: boolean }) {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!ok) return;
    const t = setTimeout(() => setOk(false), 2500);
    return () => clearTimeout(t);
  }, [ok]);
  return (
    <button type="button" className={pequeno ? "btn-link inline-flex items-center gap-1 text-caption" : "btn-ghost"}
      onClick={async () => { try { await navigator.clipboard.writeText(texto); setOk(true); } catch { setOk(false); } }}>
      {ok ? <Check size={pequeno ? 12 : 15} aria-hidden /> : <Copy size={pequeno ? 12 : 15} aria-hidden />}
      <span aria-live="polite">{ok ? "Copiado" : rotulo}</span>
    </button>
  );
}
