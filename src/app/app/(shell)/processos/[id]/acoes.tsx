"use client";
import { useState, useTransition } from "react";
import { RefreshCw, Search, Sparkles } from "lucide-react";
import { completarDoDjen, buscarPublicacoesProcesso, completarComIA, aplicarSugestoesIA, type SugestaoIA } from "../../../_actions/processos";
import { SugestoesIA } from "../ia-sugestoes";

/** Ações da ficha: consultar o DJEN (partes e dados vazios), trazer 30 dias de publicações e "Completar com IA" (itens 45, 102). */
export function FichaAcoes({ processId, iaLigada, temPublicacoes }: { processId: string; iaLigada: boolean; temPublicacoes: boolean }) {
  const [djen, startDjen] = useTransition();
  const [pubs, startPubs] = useTransition();
  const [ia, startIA] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sugestoes, setSugestoes] = useState<SugestaoIA[] | null>(null);

  const ocupado = djen || pubs || ia;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost inline-flex items-center gap-1.5" disabled={ocupado}
          onClick={() => { setMsg(null); startDjen(async () => {
            const r = await completarDoDjen(processId);
            if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
            if (!r.encontrado) { setMsg({ ok: true, text: "Nada no DJEN para esse número ainda." }); return; }
            const partes = r.partes ? `${r.partes} parte${r.partes === 1 ? " incluída" : "s incluídas"}` : "nenhuma parte nova";
            const campos = r.campos.length ? `; preenchemos ${r.campos.join(", ")}` : "";
            setMsg({ ok: true, text: `Consulta feita: ${partes}${campos}.` });
          }); }}>
          <Search size={14} aria-hidden />{djen ? "Consultando…" : "Consultar o DJEN"}
        </button>
        <button type="button" className="btn-ghost inline-flex items-center gap-1.5" disabled={ocupado}
          onClick={() => { setMsg(null); startPubs(async () => {
            const r = await buscarPublicacoesProcesso(processId);
            if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
            setMsg({ ok: true, text: r.inseridas ? `${r.inseridas} publicaç${r.inseridas === 1 ? "ão nova trazida" : "ões novas trazidas"} dos últimos 30 dias.` : "Nenhuma publicação nova nos últimos 30 dias." });
          }); }}>
          <RefreshCw size={14} aria-hidden />{pubs ? "Buscando…" : "Buscar publicações (30 dias)"}
        </button>
        {iaLigada && (
          <button type="button" className="btn-ghost inline-flex items-center gap-1.5" disabled={ocupado || !temPublicacoes}
            title={temPublicacoes ? undefined : "Precisa de pelo menos uma publicação ligada ao processo"}
            onClick={() => { setMsg(null); startIA(async () => {
              const r = await completarComIA({ processId });
              if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
              setSugestoes(r.sugestoes);
            }); }}>
            <Sparkles size={14} aria-hidden />{ia ? "Lendo publicações…" : "Completar com IA"}
          </button>
        )}
      </div>
      {!temPublicacoes && iaLigada && <p className="hint">&quot;Completar com IA&quot; lê as publicações do processo. Busque as publicações primeiro.</p>}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p>}
      {sugestoes && (
        <SugestoesIA
          sugestoes={sugestoes}
          vazio="Nada novo para completar: o que a IA achou já está no cadastro (ou não havia trecho que comprovasse)."
          onIgnorar={(s) => setSugestoes((a) => { const n = (a ?? []).filter((x) => x !== s); return n.length ? n : null; })}
          onUsar={async (lista) => {
            const r = await aplicarSugestoesIA(processId, lista.map((s) => ({ campo: s.campo, valor: s.valor, ...(s.polo ? { polo: s.polo } : {}) })));
            if (!r.ok) return r;
            setSugestoes((a) => { const n = (a ?? []).filter((x) => !lista.includes(x)); return n.length ? n : null; });
            setMsg({ ok: true, text: `${r.aplicadas} ${r.aplicadas === 1 ? "dado gravado" : "dados gravados"} com origem "IA".` });
            return { ok: true };
          }}
        />
      )}
    </div>
  );
}
