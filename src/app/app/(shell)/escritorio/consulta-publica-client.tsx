"use client";
import { useEffect, useState } from "react";
import { Landmark } from "lucide-react";
import { Skeleton } from "@/components/app/bits";
import { carregarConsultaPublica } from "../../_actions/escritorio";
import type { ConsultaPublica, EstadoTribunal } from "./consulta-publica";

const ESTADO: Record<EstadoTribunal, { label: string; cls: string }> = {
  ok: { label: "Em dia", cls: "border-brand/30 bg-brand-50 text-brand-700" },
  falhando: { label: "Falhando", cls: "border-danger/30 bg-danger-50 text-danger" },
  sem_leitura: { label: "Sem leitura", cls: "border-line text-muted" },
  nao_coberto: { label: "Não coberto", cls: "border-line bg-sunken text-muted" },
};

const quando = (ts: string | null) =>
  ts ? new Date(ts).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : null;
const n = (v: number, um: string, varios: string) => `${v.toLocaleString("pt-BR")} ${v === 1 ? um : varios}`;

/**
 * "Consulta pública dos tribunais": carrega depois da página (a leitura percorre todos os processos),
 * mostrando um esqueleto enquanto isso. Sem Suspense: a ação roda no navegador ao montar.
 */
export function ConsultaPublicaCard() {
  const [dados, setDados] = useState<ConsultaPublica | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    carregarConsultaPublica().then((r) => { if (!vivo) return; if (r.ok) setDados(r.dados); else setErro(r.error); }).catch(() => vivo && setErro("Não foi possível ler a situação dos tribunais agora."));
    return () => { vivo = false; };
  }, []);

  return (
    <section aria-labelledby="h-tribunais" aria-busy={!dados && !erro} className="card p-5 text-sm">
      <h2 id="h-tribunais" className="flex items-center gap-2 text-heading text-ink"><Landmark size={18} strokeWidth={1.5} className="text-brand-700" aria-hidden /> Consulta pública dos tribunais</h2>
      <p className="mt-1 text-small text-muted">O que conseguimos ler dos tribunais dos seus processos, sem senha nem certificado digital.</p>
      {erro ? <p role="alert" className="mt-3 text-small text-danger">{erro}</p>
        : !dados ? <div className="mt-4"><Skeleton lines={4} /><span className="sr-only">Carregando a situação dos tribunais…</span></div>
        : !dados.disponivel ? <p role="status" className="mt-3 rounded-lg bg-warn-50 p-3 text-small text-ink">A situação por tribunal fica disponível após a atualização do sistema.</p>
        : !dados.linhas.length
          ?<p className="mt-3 text-muted">Ainda não li nenhum processo do escritório. Quando houver processos ativos, os tribunais aparecem aqui.</p>
          : (
            <>
              {!dados.ligado && <p role="status" className="mt-3 rounded-lg bg-sunken p-3 text-small text-ink-2">A leitura de andamentos está desligada no momento; a lista mostra a última situação conhecida.</p>}
              {dados.ligado && dados.geralFalhando && <p role="status" className="mt-3 rounded-lg bg-danger-50 p-3 text-small text-danger">A consulta pública parou na última rodada{dados.geralErroEm ? ` (${quando(dados.geralErroEm)})` : ""}. Tentamos de novo na próxima.</p>}
              {dados.lidosAlgumaVez === 0 && <p className="mt-3 text-muted">Ainda não li nenhum processo do escritório.</p>}
              <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
                {dados.linhas.map((l) => (
                  <li key={l.sigla} className="flex flex-wrap items-start gap-3 px-3 py-2.5">
                    <span className={`badge mt-0.5 ${ESTADO[l.estado].cls}`}>{ESTADO[l.estado].label}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-ink">
                        <span className="mono font-semibold">{l.sigla === "?" ? "—" : l.sigla}</span>
                        <span className="text-ink-2"> · {n(l.processos, "processo", "processos")} · {n(l.lidos7d, "lido", "lidos")} nos últimos 7 dias</span>
                        {l.comErro > 0 && <span className="text-danger"> · {l.comErro} com erro</span>}
                      </p>
                      <p className="text-small text-muted">{l.nome}{l.ultima ? ` · última leitura ${quando(l.ultima)}` : ""}</p>
                      {l.erro && <p className="mt-0.5 max-w-prose truncate text-small text-danger" title={l.erro}>{l.erro.slice(0, 160)}</p>}
                    </div>
                  </li>
                ))}
              </ul>
              {dados.parcial && <p role="note" className="mt-2 text-small text-muted">O escritório tem muitos processos: a lista considera os primeiros {dados.limite.toLocaleString("pt-BR")}.</p>}
              <p className="mt-3 text-small text-muted">&quot;Não coberto&quot;: o tribunal não tem consulta pública que dê para ler automaticamente. Falha aqui não afeta as publicações do DJEN, só atrasa os andamentos.</p>
            </>
          )}
    </section>
  );
}
