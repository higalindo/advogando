import { rotuloOab } from "@/lib/oab-formato";
import { Activity, Check, TriangleAlert } from "lucide-react";
import { saudeDjen, horaBR, type EstadoDjen } from "../djen-saude";
import { ConsultaPublicaCard } from "../consulta-publica-client";
import { haQuanto } from "../lib";
import type { EscCtx } from "./types";

/**
 * Captura › "Saúde da leitura do DJEN" (fonte nacional + as OABs do escritório) e "Consulta pública dos tribunais"
 * (carrega depois, no navegador, com esqueleto: ConsultaPublicaCard).
 */

type OabSaude = { uf: string; number: string; active: boolean; last_synced_at: string | null; last_sync_error?: string | null };

const ESTADO_DJEN: Record<EstadoDjen, { label: string; cls: string; ok: boolean }> = {
  ok: { label: "Em dia", cls: "border-brand/30 bg-brand-50 text-brand-700", ok: true },
  instavel: { label: "Instável", cls: "border-warn/40 bg-warn-50 text-ink", ok: false },
  fora: { label: "Fora do ar", cls: "border-danger/30 bg-danger-50 text-danger", ok: false },
  atrasado: { label: "Atrasado", cls: "border-warn/40 bg-warn-50 text-ink", ok: false },
  sem_dados: { label: "Sem leitura ainda", cls: "border-line text-muted", ok: false },
};

export async function CapturaFontes({ oabs }: { ctx: EscCtx; oabs: OabSaude[] }) {
  const s = await saudeDjen();
  const e = ESTADO_DJEN[s.estado];
  const hora = horaBR(s.conferidoEm);
  // DJEN pelas OABs do escritório
  const ativas = oabs.filter((o) => o.active);
  const djenErro = ativas.filter((o) => o.last_sync_error?.trim());
  const djenUltima = ativas.map((o) => o.last_synced_at).filter((x): x is string => !!x).sort().pop() ?? null;

  return (
    <div className="space-y-4">
      <section aria-labelledby="h-saude" className="card p-5 text-sm">
        <h2 id="h-saude" className="flex items-center gap-2 text-heading text-ink"><Activity size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Saúde da leitura do DJEN</h2>
        <p className="mt-1 text-small text-muted">Se o DJEN atrasar ou sair do ar, avisamos também no Hoje e em Publicações.</p>
        <p className="mt-3 flex flex-wrap items-center gap-2 font-semibold text-ink">
          {e.ok ? <Check size={16} className="text-brand" aria-hidden /> : <TriangleAlert size={16} className="text-warn" aria-hidden />}
          {s.estado === "ok" ? `Publicações conferidas às ${hora} · DJEN ok`
            : s.estado === "sem_dados" ? "Ainda não há uma conferência completa registrada."
            : s.estado === "fora" ? `O DJEN não respondeu na conferência das ${hora}. Tentamos de novo na próxima.`
            : s.estado === "atrasado" ? `A última conferência completa foi às ${hora}. A leitura está atrasada.`
            : `Conferência das ${hora} com falha em parte das OABs. As demais chegaram normalmente.`}
        </p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-line">
          <table className="data-table min-w-[420px]">
            <caption className="sr-only">Situação das fontes de publicações</caption>
            <thead><tr><th scope="col" className="px-3 py-2.5">Fonte</th><th scope="col" className="px-3 py-2.5">Situação</th><th scope="col" className="px-3 py-2.5">Conferido</th></tr></thead>
            <tbody>
              <tr>
                <th scope="row" className="px-3 py-2.5 text-left font-semibold">DJEN</th>
                <td className="px-3 py-2.5"><span className={`badge ${e.cls}`}>{e.ok && <Check size={12} aria-hidden />}{e.label}</span></td>
                <td className="text-data px-3 py-2.5">{hora ? `às ${hora}` : "—"}{s.conferidoEm ? <span className="text-muted"> · {haQuanto(s.conferidoEm)}</span> : null}</td>
              </tr>
              <tr>
                <th scope="row" className="px-3 py-2.5 text-left font-normal text-ink-2">OABs deste escritório</th>
                <td className="px-3 py-2.5">
                  {!ativas.length ? <span className="badge border-line text-muted">Nenhuma ativa</span>
                    : djenErro.length ? <span className="badge border-danger/30 bg-danger-50 text-danger">Erro em {djenErro.length}</span>
                    : <span className="badge border-brand/30 bg-brand-50 text-brand-700"><Check size={12} aria-hidden />Em dia</span>}
                </td>
                <td className="text-data px-3 py-2.5">{djenUltima ? haQuanto(djenUltima) : "—"}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {djenErro.length > 0 && <p className="mt-2 text-small text-danger">Erro na última busca: {djenErro.map((o) => rotuloOab(o.uf, o.number)).join(", ")}.</p>}
      </section>

      <ConsultaPublicaCard />
    </div>
  );
}
