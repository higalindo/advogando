"use client";
import { useTransition } from "react";
import { useRouter } from "@/lib/nav-painel";
import { ArrowUpDown, SlidersHorizontal } from "lucide-react";
import { CATEGORIAS, CATEGORIA_ORDEM } from "../_lib/categorias";

/**
 * Filtros da caixa (item 92): Tribunal (só os que aparecem na caixa), Categoria, Vara ou órgão, OAB que recebeu e Mais
 * (Só ciência, Com prazo confirmado, Sem providência, Descartadas, Tudo), com a contagem de cada uma. Tudo na URL.
 * OAB: cada OAB do escritório ou "Nenhuma OAB do escritório" (captadas pelo número do processo ou pelo nome).
 */
export function PubFilters({ params, tribunais, oabs, orgaos = [], mais, ativos, contagens }: {
  params: Record<string, string>;
  tribunais: { tribunal: string; n: number }[];
  oabs: { id: string; label: string }[];
  orgaos?: { valor: string; label: string; n: number }[];
  mais: [string, string][];
  ativos: number;
  contagens?: Partial<Record<string, number>> | null;
}) {
  const conta = (k: string) => { const n = contagens?.[k]; return typeof n === "number" ? ` · ${n > 999 ? "999+" : n}` : ""; };
  const router = useRouter();
  const [pending, start] = useTransition();
  const ir = (k: string, v: string) => {
    const sp = new URLSearchParams(params);
    sp.delete("p");
    if (k === "f") { if (v) sp.set("f", v); else sp.delete("f"); }
    else if (v) sp.set(k, v); else sp.delete(k);
    const qs = sp.toString();
    start(() => router.push(`/app/publicacoes${qs ? `?${qs}` : ""}`, { scroll: false }));
  };
  const maisAtual = mais.some(([k]) => k === params.f) ? params.f : "";
  const limpar = () => {
    const sp = new URLSearchParams();
    if (params.f && !maisAtual) sp.set("f", params.f);
    if (params.q) sp.set("q", params.q);
    if (params.ordem) sp.set("ordem", params.ordem);
    const qs = sp.toString();
    start(() => router.push(`/app/publicacoes${qs ? `?${qs}` : ""}`, { scroll: false }));
  };

  return (
    <details className="group relative open:w-full" open={ativos > 0 || undefined}>
      <summary className="btn-ghost list-none rounded-full py-[11px] group-open:border-ink/40 group-open:bg-sunken" aria-label={`Filtros${ativos ? ` (${ativos} ativos)` : ""}`}>
        <SlidersHorizontal size={15} aria-hidden />Filtros
        {ativos > 0 && <span className="rounded-full bg-ink px-1.5 font-mono text-[11px] font-semibold tabular-nums text-sheet">{ativos}</span>}
      </summary>
      <div className="card-raised mt-2 grid gap-4 p-5 sm:grid-cols-2" aria-busy={pending || undefined}>
        <label className="text-caption font-semibold text-ink-2">Tribunal
          <select className="input mt-1" value={params.trib ?? ""} onChange={(e) => ir("trib", e.target.value)}>
            <option value="">Todos os tribunais</option>
            {tribunais.map((t) => <option key={t.tribunal} value={t.tribunal}>{t.tribunal} ({t.n})</option>)}
            {params.trib && !tribunais.some((t) => t.tribunal === params.trib) && <option value={params.trib}>{params.trib}</option>}
          </select>
        </label>
        <label className="text-caption font-semibold text-ink-2">Categoria
          <select className="input mt-1" value={params.cat ?? ""} onChange={(e) => ir("cat", e.target.value)}>
            <option value="">Todas as categorias</option>
            {CATEGORIA_ORDEM.map((c) => <option key={c} value={c}>{CATEGORIAS[c].label}</option>)}
          </select>
        </label>
        <label className="text-caption font-semibold text-ink-2 sm:col-span-2">Vara ou órgão
          <select className="input mt-1" value={params.org ?? ""} onChange={(e) => ir("org", e.target.value)} disabled={!orgaos.length && !params.org}>
            <option value="">Todos</option>
            {orgaos.map((o) => <option key={o.valor} value={o.valor}>{o.label.length > 90 ? `${o.label.slice(0, 88)}…` : o.label} ({o.n})</option>)}
            {params.org && !orgaos.some((o) => o.valor === params.org) && <option value={params.org}>{params.org.startsWith("id:") ? "Órgão selecionado" : params.org}</option>}
          </select>
        </label>
        <label className="text-caption font-semibold text-ink-2">OAB que recebeu
          <select className="input mt-1" value={params.oab ?? ""} onChange={(e) => ir("oab", e.target.value)}>
            <option value="">Todas as OABs</option>
            {oabs.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            <option value="nenhuma">Nenhuma OAB do escritório</option>
          </select>
        </label>
        <label className="text-caption font-semibold text-ink-2">Mais
          <select className="input mt-1" aria-label="Outras situações" value={maisAtual} onChange={(e) => ir("f", e.target.value || "todas")}>
            <option value="">—</option>
            {mais.map(([k, l]) => <option key={k} value={k}>{l}{conta(k)}</option>)}
          </select>
        </label>
        {(ativos > 0 || maisAtual) && (
          <div className="sm:col-span-2">
            <button type="button" className="btn-link text-small" onClick={limpar}>Limpar filtros</button>
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * Ordem da lista (?ordem=), vale em todas as abas. Sem o parâmetro, cada aba usa a própria ordem padrão
 * ("A confirmar": data fatal; as demais: mais recentes).
 */
export function PubOrdem({ params, atual, padrao, opcoes }: { params: Record<string, string>; atual: string; padrao: string; opcoes: [string, string][] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="inline-flex items-center gap-2 text-caption font-semibold text-muted" aria-busy={pending || undefined}>
      <ArrowUpDown size={13} aria-hidden />
      <span className="sr-only">Ordenar por</span>
      <select className="rounded-full border border-line-strong/60 bg-sheet py-1.5 pl-3 pr-8 text-small font-medium text-ink shadow-sheet hover:border-line-strong" value={atual}
        onChange={(e) => {
          const sp = new URLSearchParams(params);
          sp.delete("p");
          if (e.target.value === padrao) sp.delete("ordem"); else sp.set("ordem", e.target.value);
          const qs = sp.toString();
          start(() => router.push(`/app/publicacoes${qs ? `?${qs}` : ""}`, { scroll: false }));
        }}>
        {opcoes.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  );
}
