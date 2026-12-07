"use client";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/nav-painel";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { AREAS, TIPOS_TAREFA, areaLabel, isoValida, tipoLabel } from "./board-config";

type Aba = "prazos" | "tarefas" | "processos";
/** Filtros de cada aba (a busca `q` fica sempre à vista, fora do painel). */
const FILTROS: Record<Aba, string[]> = {
  prazos: ["trib", "semana", "de", "ate"],
  tarefas: ["tipo", "venc", "alta", "arq"],
  processos: ["area", "trib"],
};

const VENC_TAREFA: [string, string][] = [
  ["atrasadas", "Atrasadas"], ["hoje", "Vencem hoje"], ["estasemana", "Vence esta semana"],
  ["semana", "Vence em até 7 dias"], ["sem", "Sem data"],
];
const VENC_PRAZO: [string, string][] = [["atual", "Vence esta semana"], ["1", "Vence em até 7 dias"]];
const dmy = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Busca e filtros por aba, tudo na URL (dá para salvar e compartilhar o link).
 *  - Prazos: busca, Tribunal e "Vence esta semana" sempre à vista; "Filtros" abre a linha com vencimento e período.
 *  - Tarefas: busca, "Prioridade alta" e "Atrasadas" à vista; "Filtros (n)" abre a linha com Tipo, Vencimento e Arquivadas.
 *  - Processos: busca, Área e Tribunal à vista.
 * `acao`: botão à direita da barra (Nova tarefa, Sugerir etapas).
 */
export function BoardFilters({ tab, tribunais, total, mostrando, acao }: { tab: Aba; tribunais: string[]; total: number; mostrando: number; acao?: ReactNode }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const spRef = useRef(sp);
  spRef.current = sp;
  // Filtro escolhido aparece na hora (otimista) enquanto o quadro recarrega; "Filtrando…" avisa a espera.
  const [pend, setPend] = useState<Record<string, string | null>>({});
  const [filtrando, startFiltro] = useTransition();
  const spKey = sp.toString();
  useEffect(() => { setPend({}); }, [spKey]);
  const val = (k: string) => (k in pend ? pend[k] ?? "" : sp.get(k) ?? "");

  const aplicar = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(spRef.current.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    p.delete("card");
    setPend((cur) => ({ ...cur, ...patch }));
    startFiltro(() => router.replace(`/app/board?${p.toString()}`, { scroll: false }));
  };

  // busca com pequena espera para não recarregar a cada letra
  const enviado = useRef(sp.get("q") ?? "");
  useEffect(() => {
    const atual = spRef.current.get("q") ?? "";
    if (q.trim() === atual) return;
    const t = setTimeout(() => { enviado.current = q.trim(); aplicar({ q: q.trim() || null }); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  // a busca mudou por fora (troca de aba, "Limpar filtros" do estado vazio, link): o campo acompanha
  const qUrl = sp.get("q") ?? "";
  useEffect(() => {
    if (qUrl === enviado.current) return;
    enviado.current = qUrl;
    setQ(qUrl);
  }, [qUrl]);


  /* ---------- Segunda linha "Filtros": abre e fecha à vista (começa aberta se já houver filtro dela) ---------- */
  const DA_LINHA: Record<Aba, string[]> = { prazos: ["semana", "de", "ate"], tarefas: ["tipo", "venc", "arq"], processos: [] };
  const naLinha = DA_LINHA[tab].filter((k) => !!val(k)).length;
  const [aberto, setAberto] = useState(naLinha > 0);
  const linhaId = useId();

  /* ---------- Período da data fatal: mesma regra do servidor (data inválida é ignorada; de > até se inverte) ---------- */
  let perDe = isoValida(val("de")) ?? "", perAte = isoValida(val("ate")) ?? "";
  if (perDe && perAte && perDe > perAte) [perDe, perAte] = [perAte, perDe];
  const periodo = { de: perDe, ate: perAte };

  /* ---------- Filtros ativos (contagem e etiquetas removíveis) ---------- */
  const chips: { key: string; label: string; limpar: Record<string, null> }[] = [];
  const v = (k: string) => val(k);
  if (FILTROS[tab].includes("trib") && v("trib")) chips.push({ key: "trib", label: `Tribunal: ${v("trib")}`, limpar: { trib: null } });
  if (tab === "prazos") {
    const s = VENC_PRAZO.find(([k]) => k === v("semana"));
    if (s) chips.push({ key: "semana", label: s[1], limpar: { semana: null } });
    const { de, ate } = periodo;
    if (de || ate) chips.push({ key: "periodo", label: de && ate ? `Fatal de ${dmy(de)} a ${dmy(ate)}` : de ? `Fatal a partir de ${dmy(de)}` : `Fatal até ${dmy(ate)}`, limpar: { de: null, ate: null } });
  }
  if (tab === "tarefas") {
    if (v("tipo")) chips.push({ key: "tipo", label: tipoLabel(v("tipo")) ?? v("tipo"), limpar: { tipo: null } });
    const vv = VENC_TAREFA.find(([k]) => k === v("venc"));
    if (vv) chips.push({ key: "venc", label: vv[1], limpar: { venc: null } });
    if (v("alta") === "1") chips.push({ key: "alta", label: "Prioridade alta", limpar: { alta: null } });
    if (v("arq") === "1") chips.push({ key: "arq", label: "Arquivadas", limpar: { arq: null } });
  }
  if (tab === "processos" && v("area")) chips.push({ key: "area", label: v("area") === "sem" ? "Sem área" : areaLabel(v("area")) ?? v("area"), limpar: { area: null } });

  const n = chips.length;
  const temBusca = !!q.trim();
  const limpar = () => { setQ(""); aplicar(Object.fromEntries(["q", ...FILTROS[tab]].map((k) => [k, null]))); };
  const sel = "input w-auto py-2";
  const chipToggle = (on: boolean) => `inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-small transition-quick max-sm:min-h-10 ${on ? "border-ink bg-ink text-sheet" : "border-line bg-sheet text-ink-2 hover:bg-sunken"}`;
  const semanaOn = val("semana") === "atual";
  const altaOn = val("alta") === "1";
  const atrasadasOn = val("venc") === "atrasadas";

  return (
    <div className="mb-4" role="search" aria-label="Filtrar o quadro" aria-busy={filtrando || undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
          <label htmlFor="board-q" className="sr-only">{tab === "processos" ? "Buscar processo" : tab === "prazos" ? "Buscar por peça, cliente, partes ou número" : "Buscar tarefa ou processo"}</label>
          <input id="board-q" type="search" className="input rounded-full py-2 pl-9" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={tab === "processos" ? "Parte, cliente ou número" : tab === "prazos" ? "Peça, cliente, partes ou número" : "Tarefa, cliente ou processo"} />
        </div>

        {(tab === "prazos" || tab === "processos") && (tab === "prazos" || tribunais.length > 0) && (
          <div>
            <label htmlFor="board-trib" className="sr-only">Tribunal</label>
            <select id="board-trib" className={sel} value={val("trib")} onChange={(e) => aplicar({ trib: e.target.value || null })}>
              <option value="">Todos os tribunais</option>
              {tribunais.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        )}

        {tab === "prazos" && (
          <button type="button" role="switch" aria-checked={semanaOn} className="inline-flex items-center gap-2 rounded-full px-1 py-1 text-small text-ink-2 hover:text-ink max-sm:min-h-10"
            onClick={() => aplicar({ semana: semanaOn ? null : "atual" })} title="De segunda a domingo">
            <span aria-hidden className={`relative inline-block h-5 w-9 rounded-full transition-quick ${semanaOn ? "bg-ink" : "bg-line-strong/40"}`}>
              <span className={`absolute top-0.5 size-4 rounded-full bg-sheet shadow-sheet transition-quick ${semanaOn ? "left-[1.125rem]" : "left-0.5"}`} />
            </span>
            Vence esta semana
          </button>
        )}

        {tab === "tarefas" && (
          <>
            <button type="button" className={chipToggle(altaOn)} aria-pressed={altaOn} onClick={() => aplicar({ alta: altaOn ? null : "1" })}>
              Prioridade alta
            </button>
            <button type="button" className={chipToggle(atrasadasOn)} aria-pressed={atrasadasOn} onClick={() => aplicar({ venc: atrasadasOn ? null : "atrasadas" })}>
              Atrasadas
            </button>
          </>
        )}

        {tab === "processos" && (
          <div>
            <label htmlFor="board-area" className="sr-only">Área</label>
            <select id="board-area" className={sel} value={val("area")} onChange={(e) => aplicar({ area: e.target.value || null })}>
              <option value="">Todas as áreas</option>
              {[...AREAS].sort((a, b) => (a[0] === "outra" ? 1 : b[0] === "outra" ? -1 : a[1].localeCompare(b[1], "pt-BR"))).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              <option value="sem">Sem área</option>
            </select>
          </div>
        )}

        {tab !== "processos" && (
          <button type="button" className={`btn-ghost rounded-full py-2 ${naLinha ? "border-ink/40 bg-sunken text-ink" : ""}`}
            aria-expanded={aberto} aria-controls={linhaId} onClick={() => setAberto((o) => !o)}>
            <SlidersHorizontal size={15} aria-hidden /> Filtros{naLinha ? ` (${naLinha})` : ""}
            {naLinha > 0 && <span className="sr-only">{naLinha === 1 ? " filtro ativo" : " filtros ativos"}</span>}
          </button>
        )}

        {(n > 0 || temBusca) && (
          <button type="button" className="btn-link inline-flex items-center gap-1" onClick={limpar}>
            <X size={14} aria-hidden /> Limpar filtros
          </button>
        )}
        <p className="ml-auto text-small tabular text-muted" aria-live="polite">
          {filtrando ? "Filtrando…" : n > 0 || temBusca ? `Mostrando ${mostrando} de ${total}` : `${total} ${total === 1 ? "item" : "itens"}`}
        </p>
        {acao}
      </div>

      {tab !== "processos" && (
        <div id={linhaId} hidden={!aberto} className="mt-2 flex flex-wrap items-end gap-3 rounded-[14px] border border-line bg-sheet p-3 shadow-sheet">
          {tab === "prazos" && (
            <>
              <div>
                <label htmlFor="board-semana" className="label">Vencimento</label>
                <select id="board-semana" className={sel} value={val("semana")} onChange={(e) => aplicar({ semana: e.target.value || null })}>
                  <option value="">Qualquer data</option>
                  {VENC_PRAZO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <fieldset className="flex flex-wrap items-end gap-2">
                <legend className="label">Data fatal no período</legend>
                <div>
                  <label htmlFor="board-de" className="text-small font-medium text-ink-2">De</label>
                  <input id="board-de" type="date" className={sel} value={periodo.de} max={periodo.ate || undefined}
                    onChange={(e) => aplicar({ de: isoValida(e.target.value) })} />
                </div>
                <div>
                  <label htmlFor="board-ate" className="text-small font-medium text-ink-2">Até</label>
                  <input id="board-ate" type="date" className={sel} value={periodo.ate} min={periodo.de || undefined}
                    onChange={(e) => aplicar({ ate: isoValida(e.target.value) })} />
                </div>
              </fieldset>
              <p className="hint basis-full">“Esta semana” vai de segunda a domingo. Com a data inicial, entram também os prazos já cumpridos no período.</p>
            </>
          )}

          {tab === "tarefas" && (
            <>
              <div>
                <label htmlFor="board-tipo" className="label">Tipo</label>
                <select id="board-tipo" className={sel} value={val("tipo")} onChange={(e) => aplicar({ tipo: e.target.value || null })}>
                  <option value="">Todos os tipos</option>
                  {TIPOS_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="board-venc" className="label">Vencimento</label>
                <select id="board-venc" className={sel} value={val("venc")} onChange={(e) => aplicar({ venc: e.target.value || null })}>
                  <option value="">Qualquer data</option>
                  {VENC_TAREFA.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <button type="button" className={chipToggle(val("arq") === "1")} aria-pressed={val("arq") === "1"} onClick={() => aplicar({ arq: val("arq") === "1" ? null : "1" })}>
                Arquivadas
              </button>
            </>
          )}
          {naLinha > 0 && (
            <button type="button" className="btn-link ml-auto text-sm" onClick={() => aplicar(Object.fromEntries(DA_LINHA[tab].map((k) => [k, null])))}>
              Limpar estes filtros
            </button>
          )}
        </div>
      )}

      {n > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Filtros ativos">
          {chips.map((c) => (
            <li key={c.key}>
              <button type="button" className="badge inline-flex items-center gap-1 rounded-full border-line bg-sheet px-2.5 py-1 text-xs text-ink shadow-sheet hover:bg-sunken max-sm:min-h-10 max-sm:px-3"
                onClick={() => aplicar(c.limpar)} aria-label={`Tirar o filtro ${c.label}`}>
                {c.label} <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
