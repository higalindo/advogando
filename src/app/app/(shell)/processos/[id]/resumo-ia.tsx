"use client";
import Link from "@/components/link";
import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@/lib/nav-painel";
import { CheckCircle2, MoreHorizontal, Sparkles, X } from "lucide-react";
import {
  gerarResumoIA, marcarResumoConferido, alternarIAProcesso, sugestoesDoProcesso, descartarSugestaoIA, aplicarSugestoesIA,
  type ResumoIA as Resumo, type ItemResumo, type SugestaoIA,
} from "../../../_actions/processos";
import { SugestoesIA } from "../ia-sugestoes";

/** dd/mm */
const dm = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "");
const quando = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Até onde a ficha mostra tópicos; o resto fica no "Resumo completo". */
const TOPICOS_NO_CARTAO = 3;

/** Chip da fonte: "Publicação dd/mm" (ou o rótulo da fonte externa, quando o item trouxer). */
function Origem({ it }: { it: ItemResumo }) {
  if (!it.pub) return null;
  const fonte = (it as ItemResumo & { fonte?: string | null }).fonte?.trim() || "Publicação";
  return (
    <Link href={`/app/publicacoes/${it.pub}`} className="badge ml-1.5 whitespace-nowrap rounded-md border-line bg-canvas align-middle font-mono text-[0.6875rem] font-normal text-ink-2 hover:text-brand-700"
      title="Abrir a publicação de onde veio">
      {fonte}{it.data ? ` ${dm(it.data)}` : ""}
    </Link>
  );
}

function Lista({ itens }: { itens: ItemResumo[] }) {
  return (
    <ul className="max-w-[72ch] space-y-1.5 text-ui font-normal text-ink">
      {itens.map((b, i) => <li key={i} className="flex gap-2"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" /><span>{b.texto}<Origem it={b} /></span></li>)}
    </ul>
  );
}

/* ---------- Painel lateral "Resumo completo" ---------- */

type Secao = "resumo" | "mudou" | "atencao" | "proximo";

const FOCAVEIS = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** Mantém o Tab dentro do painel. */
function prenderTab(e: ReactKeyboardEvent, root: HTMLElement | null) {
  if (e.key !== "Tab" || !root) return;
  const els = [...root.querySelectorAll<HTMLElement>(FOCAVEIS)].filter((el) => el.offsetParent !== null);
  if (!els.length) { e.preventDefault(); return; }
  const first = els[0], last = els[els.length - 1];
  const dentro = root.contains(document.activeElement);
  if (e.shiftKey && (document.activeElement === first || !dentro)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !dentro)) { e.preventDefault(); first.focus(); }
}

function PainelResumo({ aberto, secao, onFechar, resumo, rodape }: {
  aberto: boolean; secao: Secao | null; onFechar: () => void; resumo: Resumo; rodape: ReactNode;
}) {
  const painel = useRef<HTMLDivElement>(null);
  const fechar = useRef<HTMLButtonElement>(null);
  const antes = useRef<Element | null>(null);
  const base = useId();
  const tituloId = `${base}-t`;
  const idDe = (s: Secao) => `${base}-${s}`;

  // Foco: entra no painel (na seção pedida, se houver) e volta para quem abriu ao fechar.
  useEffect(() => {
    if (!aberto) return;
    antes.current = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const alvo = secao ? document.getElementById(`${idDe(secao)}-h`) : null;
    if (alvo) { alvo.scrollIntoView({ block: "start" }); alvo.focus({ preventScroll: true }); }
    else fechar.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (antes.current instanceof HTMLElement) antes.current.focus();
      antes.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, secao]);

  if (!aberto) return null;

  // Função (não componente): não remonta as seções a cada render.
  const bloco = (id: Secao, titulo: string, children: ReactNode) => (
    <section aria-labelledby={`${idDe(id)}-h`} className="scroll-mt-4">
      <h3 id={`${idDe(id)}-h`} tabIndex={-1} className="eyebrow mb-2 outline-none focus-visible:ring-2 focus-visible:ring-brand">{titulo}</h3>
      {children}
    </section>
  );

  return createPortal(
    <div className="fixed inset-0 z-50" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onFechar(); } prenderTab(e, painel.current); }}>
      <div aria-hidden className="absolute inset-0 bg-scrim" onClick={onFechar} />
      <div ref={painel} role="dialog" aria-modal="true" aria-labelledby={tituloId}
        className="app-gaveta-dir fixed inset-y-0 right-0 flex w-full max-w-[540px] flex-col border-l border-line bg-sheet text-ink shadow-overlay">
        <header className="flex items-center gap-2 border-b border-line px-5 py-4">
          <h2 id={tituloId} className="text-title-3 text-ink">Resumo completo</h2>
          <span className="badge inline-flex items-center gap-1 rounded-md border-brand-100 bg-brand-50 text-brand-700"><Sparkles size={11} aria-hidden />IA</span>
          <button ref={fechar} type="button" className="btn-ghost ml-auto size-11 shrink-0 p-0 sm:size-9" aria-label="Fechar o resumo completo" onClick={onFechar}>
            <X size={18} strokeWidth={1.5} aria-hidden />
          </button>
        </header>
        <div className="relative min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-5">
          {bloco("resumo", "Em poucas palavras", <>
            {resumo.titulo && <p className="mb-1 max-w-[72ch] text-ui font-medium text-ink">{resumo.titulo}</p>}
            {resumo.linha && resumo.linha !== resumo.titulo && <p className="mb-3 max-w-[72ch] text-small text-ink-2">{resumo.linha}</p>}
            {resumo.bullets.length > 0 ? <Lista itens={resumo.bullets} /> : <p className="text-small text-muted">Sem tópicos.</p>}
          </>)}
          {resumo.mudou.length > 0 && bloco("mudou", "O que mudou", <Lista itens={resumo.mudou} />)}
          {resumo.atencao.length > 0 && bloco("atencao", "Pontos de atenção", <Lista itens={resumo.atencao} />)}
          {resumo.proximo && bloco("proximo", "Próximo passo",
            <p className="max-w-[72ch] rounded-[12px] border border-brand-100 bg-brand-50 px-3.5 py-2.5 text-ui text-ink">{resumo.proximo.texto}<Origem it={resumo.proximo} /></p>,
          )}
        </div>
        <footer className="border-t border-line px-5 py-3 text-caption text-muted">{rodape}</footer>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Resumo do processo pela IA: manchete, até 3 tópicos com a publicação de origem, próximo passo,
 * "Pontos de atenção" e "O que mudou" (abrem o painel "Resumo completo" na seção), conferência e desligar por processo.
 * Gera sozinho quando não há resumo ou chegou publicação depois dele (só para quem edita).
 */
export function ResumoIACard({ processId, resumo, geradoEm, conferidoEm, desligada, iaEscritorio, podeEditar, ultimaPub, temPubs }: {
  processId: string; resumo: Resumo | null; geradoEm: string | null; conferidoEm: string | null; desligada: boolean;
  iaEscritorio: boolean; podeEditar: boolean; ultimaPub: string | null; temPubs: boolean;
}) {
  const router = useRouter();
  const [atual, setAtual] = useState(resumo);
  const [erro, setErro] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [painel, setPainel] = useState<{ secao: Secao | null } | null>(null);
  const [pending, start] = useTransition();
  const tentou = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => { setAtual(resumo); }, [resumo]);

  // Menu "Mais ações": fecha no Esc (foco volta ao botão) e ao clicar fora.
  useEffect(() => {
    if (!menu) return;
    const fora = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [menu]);

  const gerar = () => {
    setErro(null); setMenu(false);
    start(async () => {
      const r = await gerarResumoIA(processId);
      if (!r.ok) { setErro(r.error); return; }
      setAtual(r.resumo); router.refresh();
    });
  };
  const velho = !atual || (!!ultimaPub && !!geradoEm && ultimaPub > geradoEm);
  useEffect(() => {
    if (tentou.current || desligada || !iaEscritorio || !podeEditar || !temPubs || !velho) return;
    tentou.current = true;
    gerar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desligada, iaEscritorio, podeEditar, temPubs, velho]);

  const acao = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setErro(null); setMenu(false);
    start(async () => { const r = await fn(); if (!r.ok) setErro(r.error); else router.refresh(); });
  };

  if (!iaEscritorio) return null;
  if (desligada) {
    return (
      <section className="card flex flex-wrap items-center gap-3 p-5 text-small text-ink-2" aria-label="Resumo do processo">
        <Sparkles size={14} aria-hidden className="text-muted" />A IA está desligada neste processo.
        {podeEditar && <button type="button" className="btn-link ml-auto text-sm" disabled={pending} onClick={() => acao(() => alternarIAProcesso(processId, false))}>Ligar a IA</button>}
        {erro && <p role="alert" className="w-full text-danger">{erro}</p>}
      </section>
    );
  }

  const abrir = (secao: Secao | null) => setPainel({ secao });
  const rodape = atual ? (
    <>
      {geradoEm ? <>Gerado em {quando(geradoEm)}</> : "Gerado agora"} com base em {atual.base} publicaç{atual.base === 1 ? "ão" : "ões"}{atual.ate ? <> até {dm(atual.ate)}</> : null}.
      {" "}Sugestão da IA. A decisão é sua.
    </>
  ) : null;
  const itemMenu = "block w-full rounded-md px-3 py-2 text-left text-ui hover:bg-sunken focus-visible:bg-sunken disabled:opacity-50";

  return (
    <section className="card p-5" aria-labelledby="resumo-ia-t">
      <div className="flex items-start gap-2">
        <h2 id="resumo-ia-t" className="inline-flex items-center gap-2 text-title-3 text-ink">
          Resumo do processo
          <span className="badge inline-flex items-center gap-1 rounded-md border-brand-100 bg-brand-50 text-brand-700"><Sparkles size={11} aria-hidden />IA</span>
        </h2>
        {conferidoEm && <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700"><CheckCircle2 size={11} aria-hidden className="mr-1" />Conferido</span>}
        {podeEditar && (
          <div ref={menuRef} className="relative ml-auto"
            onKeyDown={(e) => { if (e.key === "Escape" && menu) { e.stopPropagation(); setMenu(false); menuBtn.current?.focus(); } }}>
            <button ref={menuBtn} type="button" className="rounded-md p-1 text-muted hover:bg-sunken hover:text-ink" aria-label="Mais ações do resumo"
              aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
              <MoreHorizontal size={16} aria-hidden />
            </button>
            {menu && (
              <div role="menu" aria-label="Mais ações do resumo" className="absolute right-0 z-20 mt-1 w-64 rounded-[12px] border border-line bg-sheet p-1.5 shadow-overlay">
                <button role="menuitem" type="button" className={itemMenu} disabled={pending || !temPubs} onClick={gerar}>Atualizar agora</button>
                <button role="menuitem" type="button" className={itemMenu} disabled={pending || !atual}
                  onClick={() => acao(() => marcarResumoConferido(processId, !conferidoEm))}>{conferidoEm ? "Tirar a marca de conferido" : "Marcar como conferido"}</button>
                <button role="menuitem" type="button" className={`${itemMenu} text-danger`} disabled={pending}
                  onClick={() => acao(() => alternarIAProcesso(processId, true))}>Desligar a IA neste processo</button>
              </div>
            )}
          </div>
        )}
      </div>
      {pending && !atual && <p className="mt-3 text-small text-muted" role="status">Lendo as publicações…</p>}
      {!atual && !pending && (
        <p className="mt-3 font-voice text-[0.9375rem]">{temPubs ? "Ainda sem resumo." : "O resumo aparece quando chegar a primeira publicação deste processo."}
          {temPubs && podeEditar && <> <button type="button" className="btn-link text-sm" onClick={gerar}>Gerar resumo</button></>}
        </p>
      )}
      {atual && (
        <>
          <div className="mt-3 grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-6">
            <div className="min-w-0 space-y-3">
              {atual.titulo && <p className="max-w-[72ch] text-title-3 text-ink">{atual.titulo}</p>}
              {atual.bullets.length > 0 && <Lista itens={atual.bullets.slice(0, TOPICOS_NO_CARTAO)} />}
              {atual.bullets.length > TOPICOS_NO_CARTAO && (
                <button type="button" className="btn-link text-sm" onClick={() => abrir("resumo")}>
                  Mais {atual.bullets.length - TOPICOS_NO_CARTAO} no resumo completo
                </button>
              )}
            </div>
            {(atual.proximo || atual.atencao.length > 0 || atual.mudou.length > 0) && (
              <div className="min-w-0 space-y-3">
                {atual.proximo && (
                  <p className="max-w-[72ch] rounded-[12px] border border-brand-100 bg-brand-50 px-3.5 py-2.5 text-ui text-ink">
                    <span className="text-overline text-brand-700">Próximo passo </span>{atual.proximo.texto}<Origem it={atual.proximo} />
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {atual.atencao.length > 0 && <button type="button" className="btn-ghost px-3 py-1.5 text-sm" aria-haspopup="dialog" onClick={() => abrir("atencao")}>Pontos de atenção · <span className="font-mono">{atual.atencao.length}</span></button>}
                  {atual.mudou.length > 0 && <button type="button" className="btn-ghost px-3 py-1.5 text-sm" aria-haspopup="dialog" onClick={() => abrir("mudou")}>O que mudou · <span className="font-mono">{atual.mudou.length}</span></button>}
                </div>
              </div>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
            <p className="min-w-0 max-w-[72ch] flex-1 text-caption text-muted">
              {rodape}{pending && " Atualizando…"}
            </p>
            <button type="button" className="btn-ghost shrink-0 px-3 py-1.5 text-sm" aria-haspopup="dialog" onClick={() => abrir(null)}>Resumo completo</button>
          </div>
        </>
      )}
      {erro && <p role="alert" className="mt-2 text-small text-danger">{erro}</p>}
      {atual && (
        <PainelResumo aberto={!!painel} secao={painel?.secao ?? null} onFechar={() => setPainel(null)} resumo={atual} rodape={rodape} />
      )}
    </section>
  );
}

/** Sugestões da IA para o cadastro (lidas das publicações, guardadas no processo). "Aplicar" ou "Manter o meu". */
export function SugestoesCard({ processId, podeEditar }: { processId: string; podeEditar: boolean }) {
  const [lista, setLista] = useState<SugestaoIA[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    void sugestoesDoProcesso(processId).then((r) => { if (vivo && r.ok) setLista(r.sugestoes.length ? r.sugestoes : null); });
    return () => { vivo = false; };
  }, [processId]);
  if (!podeEditar || (!lista && !msg)) return null;
  return (
    <section className="card p-5" aria-labelledby="sug-ia-t">
      <h2 id="sug-ia-t" className="mb-2 inline-flex items-center gap-2 text-title-3 text-ink">
        <Sparkles size={15} aria-hidden className="text-brand-700" />Sugestões
      </h2>
      {msg && <p role="status" className="mb-2 text-small text-brand">{msg}</p>}
      {lista && (
        <SugestoesIA
          embutido
          sugestoes={lista}
          vazio="Nada novo para completar."
          onIgnorar={(s) => {
            setLista((a) => { const n = (a ?? []).filter((x) => x !== s); return n.length ? n : null; });
            void descartarSugestaoIA(processId, { campo: s.campo, valor: s.valor });
          }}
          onUsar={async (escolhidas) => {
            const r = await aplicarSugestoesIA(processId, escolhidas.map((s) => ({ campo: s.campo, valor: s.valor, ...(s.polo ? { polo: s.polo } : {}) })));
            if (!r.ok) return r;
            setLista((a) => { const n = (a ?? []).filter((x) => !escolhidas.includes(x)); return n.length ? n : null; });
            setMsg(`${r.aplicadas} ${r.aplicadas === 1 ? "dado gravado" : "dados gravados"} com origem "IA".`);
            return { ok: true };
          }}
        />
      )}
    </section>
  );
}
