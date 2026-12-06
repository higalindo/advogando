"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, MoreHorizontal, Sparkles } from "lucide-react";
import {
  gerarResumoIA, marcarResumoConferido, alternarIAProcesso, sugestoesDoProcesso, descartarSugestaoIA, aplicarSugestoesIA,
  type ResumoIA as Resumo, type ItemResumo, type SugestaoIA,
} from "../../../_actions/processos";
import { SugestoesIA } from "../ia-sugestoes";
import { Modal } from "../modal";

const dm = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const quando = (ts: string) => new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Origem({ it }: { it: ItemResumo }) {
  if (!it.pub) return null;
  return (
    <Link href={`/app/publicacoes/${it.pub}`} className="badge ml-1.5 rounded-md border-line bg-canvas align-middle font-mono text-[0.6875rem] text-ink-2 hover:text-brand-700"
      title="Abrir a publicação de onde veio">
      DJEN{it.data ? ` ${dm(it.data)}` : ""}
    </Link>
  );
}

function Lista({ itens }: { itens: ItemResumo[] }) {
  return (
    <ul className="space-y-1.5 text-ui font-normal text-ink">
      {itens.map((b, i) => <li key={i} className="flex gap-2"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" /><span>{b.texto}<Origem it={b} /></span></li>)}
    </ul>
  );
}

/**
 * Resumo do processo pela IA: pontos principais com a publicação de origem, próximo passo,
 * "Pontos de atenção" e "O que mudou" (gaveta com o resumo completo), conferência e desligar por processo.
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
  const [gaveta, setGaveta] = useState(false);
  const [pending, start] = useTransition();
  const tentou = useRef(false);
  useEffect(() => { setAtual(resumo); }, [resumo]);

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
      <section className="card flex flex-wrap items-center gap-3 p-5 text-small text-ink-2" aria-label="Resumo da IA">
        <Sparkles size={14} aria-hidden className="text-muted" />A IA está desligada neste processo.
        {podeEditar && <button type="button" className="btn-link ml-auto text-sm" disabled={pending} onClick={() => acao(() => alternarIAProcesso(processId, false))}>Ligar a IA</button>}
        {erro && <p role="alert" className="w-full text-danger">{erro}</p>}
      </section>
    );
  }

  return (
    <section className="card p-5" aria-labelledby="resumo-ia-t">
      <div className="flex items-start gap-2">
        <h2 id="resumo-ia-t" className="inline-flex items-center gap-1.5 text-overline text-brand-700"><Sparkles size={13} aria-hidden />Resumo da IA</h2>
        {conferidoEm && <span className="badge rounded-md border-brand-100 bg-brand-50 text-brand-700"><CheckCircle2 size={11} aria-hidden className="mr-1" />Conferido</span>}
        {podeEditar && (
          <div className="relative ml-auto">
            <button type="button" className="rounded-md p-1 text-muted hover:bg-sunken hover:text-ink" aria-label="Opções do resumo" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
              <MoreHorizontal size={16} aria-hidden />
            </button>
            {menu && (
              <div role="menu" className="absolute right-0 z-20 mt-1 w-60 rounded-[12px] border border-line bg-sheet p-1.5 shadow-overlay">
                <button role="menuitem" type="button" className="block w-full rounded-md px-3 py-2 text-left text-ui hover:bg-sunken" disabled={pending || !temPubs} onClick={gerar}>Atualizar agora</button>
                {atual && <button role="menuitem" type="button" className="block w-full rounded-md px-3 py-2 text-left text-ui hover:bg-sunken" onClick={() => acao(() => marcarResumoConferido(processId, !conferidoEm))}>{conferidoEm ? "Tirar a marca de conferido" : "Marcar como conferido"}</button>}
                <button role="menuitem" type="button" className="block w-full rounded-md px-3 py-2 text-left text-ui text-danger hover:bg-sunken" onClick={() => acao(() => alternarIAProcesso(processId, true))}>Desligar a IA neste processo</button>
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
        <div className="mt-3 space-y-3">
          {atual.titulo && <p className="text-title-3 text-ink">{atual.titulo}</p>}
          {atual.bullets.length > 0 && <Lista itens={atual.bullets} />}
          {atual.proximo && (
            <p className="rounded-[12px] border border-brand-100 bg-brand-50 px-3.5 py-2.5 text-ui text-ink">
              <span className="text-overline text-brand-700">Próximo passo </span>{atual.proximo.texto}<Origem it={atual.proximo} />
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {atual.atencao.length > 0 && <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setGaveta(true)}>Pontos de atenção · <span className="font-mono">{atual.atencao.length}</span></button>}
            {atual.mudou.length > 0 && <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setGaveta(true)}>O que mudou · <span className="font-mono">{atual.mudou.length}</span></button>}
          </div>
          <p className="text-caption text-muted">
            {geradoEm ? <>Gerado em {quando(geradoEm)}</> : "Gerado agora"} com base em {atual.base} publicaç{atual.base === 1 ? "ão" : "ões"}{atual.ate ? <> até {dm(atual.ate)}</> : null}.
            {pending && " Atualizando…"} Confira na publicação antes de agir.
          </p>
        </div>
      )}
      {erro && <p role="alert" className="mt-2 text-small text-danger">{erro}</p>}
      {atual && (
        <Modal aberto={gaveta} titulo="Resumo completo" onFechar={() => setGaveta(false)}>
          <div className="space-y-5">
            {atual.bullets.length > 0 && <div><h3 className="eyebrow mb-2">Pontos principais</h3><Lista itens={atual.bullets} /></div>}
            {atual.mudou.length > 0 && <div><h3 className="eyebrow mb-2">O que mudou</h3><Lista itens={atual.mudou} /></div>}
            {atual.atencao.length > 0 && <div><h3 className="eyebrow mb-2">Pontos de atenção</h3><Lista itens={atual.atencao} /></div>}
            {atual.proximo && <div><h3 className="eyebrow mb-2">Próximo passo</h3><Lista itens={[atual.proximo]} /></div>}
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Sugestões da IA para o cadastro (lidas das publicações, guardadas no processo). Aplicar ou "Manter o meu". */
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
      <h2 id="sug-ia-t" className="mb-2 inline-flex items-center gap-1.5 text-overline text-brand-700"><Sparkles size={13} aria-hidden />Sugestões da IA para o cadastro</h2>
      {msg && <p role="status" className="mb-2 text-small text-brand">{msg}</p>}
      {lista && (
        <SugestoesIA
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
