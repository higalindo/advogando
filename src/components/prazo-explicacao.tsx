import type { PrazoStep, Contagem } from "@/lib/prazos";
import { fmtBR } from "@/lib/prazos";
import { isJusticaFederalSigla } from "@/lib/cnj";
import { DOBRO, normalizarDobro, type DobroMotivo } from "@/app/app/(shell)/publicacoes/_lib/dobro";

/** Lista "como contamos" — usada na calculadora pública e no app. */
export function PrazoExplicacao({ steps, avisos, compact = false }: { steps: PrazoStep[]; avisos?: string[]; compact?: boolean }) {
  const marcos = steps.filter((s) => s.kind === "marco" || s.kind === "vencimento" || (s.kind === "contado" && s.label === "Dia 1"));
  const pulados = steps.filter((s) => s.kind === "pulado" && !/sábado|domingo/.test(s.detail ?? ""));
  return (
    <div className="space-y-4 text-small">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
        {marcos.map((s) => (
          <div key={s.label + s.date} className="contents">
            <dt className="text-muted">{s.label === "Dia 1" ? "Início da contagem (dia 1)" : s.label}</dt>
            <dd className={`text-data ${s.kind === "vencimento" ? "font-semibold text-ink" : "text-ink-2"}`}>{fmtBR(s.date)}</dd>
          </div>
        ))}
      </dl>
      {pulados.length > 0 && (
        <details open={!compact}>
          <summary className="cursor-pointer text-ui text-ink">Não contaram ({pulados.length} dias além dos fins de semana)</summary>
          <ul className="mt-2 max-h-56 space-y-0.5 overflow-y-auto pl-1 text-caption text-ink-2">
            {pulados.map((s) => <li key={s.date + s.detail}><span className="text-data text-[0.75rem]">{s.date.split("-").reverse().join("/")}</span> — {s.detail}</li>)}
          </ul>
        </details>
      )}
      {avisos?.map((a) => <p key={a} className="rounded-lg bg-warn-50 px-3 py-2 text-caption text-ink-2">{a}</p>)}
    </div>
  );
}

/* ---------- "Como contamos" completo (item 36) ---------- */

/** O que fica gravado em deadlines.explanation (motor, sync, recálculo e lançamento manual). */
export type ExplicacaoPrazo = {
  steps?: PrazoStep[];
  resumo?: string;
  avisos?: string[];
  trecho?: string | null;
  versao?: string;
  calculado_em?: string;
  dobro_motivo?: string | null;
  dobro_fundamento?: string | null;
  dobro_para?: string | null;
  publicacao?: string;
  tribunal?: string | null;
  meta_dias?: number;
  lancado_por?: string;
};

/** Lê `explanation` com segurança (versões antigas gravavam `[]`). */
export function lerExplicacao(v: unknown): ExplicacaoPrazo {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  return {
    steps: Array.isArray(o.steps) ? (o.steps as PrazoStep[]).filter((s) => s && typeof s.date === "string" && typeof s.label === "string") : [],
    resumo: typeof o.resumo === "string" ? o.resumo : undefined,
    avisos: Array.isArray(o.avisos) ? (o.avisos as unknown[]).filter((a): a is string => typeof a === "string") : [],
    trecho: typeof o.trecho === "string" ? o.trecho : null,
    versao: typeof o.versao === "string" ? o.versao : undefined,
    calculado_em: typeof o.calculado_em === "string" ? o.calculado_em : undefined,
    dobro_motivo: typeof o.dobro_motivo === "string" ? o.dobro_motivo : null,
    dobro_fundamento: typeof o.dobro_fundamento === "string" ? o.dobro_fundamento : null,
    dobro_para: typeof o.dobro_para === "string" ? o.dobro_para : null,
    publicacao: typeof o.publicacao === "string" ? o.publicacao : undefined,
    tribunal: typeof o.tribunal === "string" ? o.tribunal : null,
    meta_dias: typeof o.meta_dias === "number" ? o.meta_dias : undefined,
    lancado_por: typeof o.lancado_por === "string" ? o.lancado_por : undefined,
  };
}

const temRecesso = (steps: PrazoStep[]) => steps.some((s) => /20\/12 a 20\/01/.test(s.detail ?? ""));
const temFeriado = (steps: PrazoStep[]) => steps.some((s) => /^feriado/i.test(s.detail ?? ""));
const ehFimDeSemana = (s: PrazoStep) => s.kind === "pulado" && /^(sábado|domingo)$/.test(s.detail ?? "");

/** Fundamentos legais aplicados na conta, derivados dos passos e das escolhas. */
export function fundamentosDoPrazo(o: { contagem: Contagem; emDobro: boolean; dobroMotivo: DobroMotivo | null; steps: PrazoStep[]; tribunal?: string | null; dobroFundamento?: string | null }): string[] {
  const f: string[] = [
    "Lei 11.419/2006, art. 4º, §3º — considera-se publicada no 1º dia útil após a disponibilização no Diário eletrônico.",
    "Lei 11.419/2006, art. 4º, §4º — o prazo começa no 1º dia útil após a publicação.",
  ];
  if (o.contagem === "uteis") {
    f.push("CPC, art. 219 — nos prazos processuais contam só os dias úteis.");
    f.push("CPC, art. 224 — exclui o dia do começo e inclui o do vencimento.");
    f.push("CPC, art. 216 — sábados, domingos e dias sem expediente forense são feriados para efeito forense.");
    if (temRecesso(o.steps)) f.push("CPC, art. 220 — suspensão dos prazos de 20 de dezembro a 20 de janeiro.");
  } else {
    f.push("CPP, art. 798 — prazos contínuos; vencendo em dia sem expediente, prorroga para o dia útil seguinte (§3º).");
    if (temRecesso(o.steps)) f.push("CPP, art. 798-A — suspensão de 20 de dezembro a 20 de janeiro, salvo réu preso e medidas urgentes.");
  }
  if (temFeriado(o.steps)) {
    f.push("Feriados nacionais (Lei 662/1949 e Lei 6.802/1980) e os cadastrados para o tribunal.");
    if (isJusticaFederalSigla(o.tribunal)) f.push("Lei 5.010/1966, art. 62 — feriados da Justiça Federal.");
  }
  if (o.emDobro) {
    const fund = o.dobroMotivo ? DOBRO[o.dobroMotivo].fundamento : null;
    f.push(fund ?? (o.dobroFundamento ? `${o.dobroFundamento} — prazo em dobro.` : "Prazo em dobro (CPC, arts. 180, 183, 186 ou 229) — confira para quem corre."));
  } else if (o.dobroFundamento && o.dobroMotivo && o.dobroMotivo !== "comum") {
    // Motivo que dobraria, mas a regra afastou (processo eletrônico ou Juizado Especial)
    f.push(`${o.dobroFundamento} — sem prazo em dobro neste caso.`);
  }
  return f;
}

const quando = (iso?: string) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/**
 * "Como contamos": frase-resumo, linha do tempo, o que foi considerado, o que não contou (com motivo legal),
 * o que conferir, fundamentos legais e a versão das regras usadas.
 */
export function ComoContamos({ ex, prazoDias, contagem, emDobro, dobroMotivo, tribunal, metaInterna, dataFim, idBase }: {
  ex: ExplicacaoPrazo;
  prazoDias: number | null;
  contagem: Contagem;
  emDobro: boolean;
  dobroMotivo?: string | null;
  tribunal?: string | null;
  metaInterna?: string | null;
  dataFim?: string | null;
  idBase: string;
}) {
  const steps = ex.steps ?? [];
  const motivo = normalizarDobro(dobroMotivo) ?? normalizarDobro(ex.dobro_motivo) ?? normalizarDobro(ex.dobro_para);
  const manual = !steps.length;

  type Marco = { date: string; label: string; forte?: boolean };
  const marcos: Marco[] = [];
  for (const s of steps) {
    if (s.kind === "marco") marcos.push({ date: s.date, label: s.label === "Considera-se publicada" ? "Considerada publicada" : s.label });
    else if (s.kind === "contado" && s.label === "Dia 1") marcos.push({ date: s.date, label: "Início da contagem (dia 1)" });
    else if (s.kind === "vencimento") marcos.push({ date: s.date, label: "Data fatal", forte: true });
  }
  if (!marcos.some((m) => m.forte) && dataFim) marcos.push({ date: dataFim.slice(0, 10), label: "Data fatal", forte: true });
  if (metaInterna && dataFim && metaInterna.slice(0, 10) < dataFim.slice(0, 10)) marcos.push({ date: metaInterna.slice(0, 10), label: "Meta interna do escritório" });
  marcos.sort((a, b) => (a.date === b.date ? (a.forte ? 1 : -1) : a.date < b.date ? -1 : 1));

  const naoContaram = steps.filter((s) => s.kind === "pulado" && !ehFimDeSemana(s));
  const fimDeSemana = steps.filter(ehFimDeSemana).length;
  const efetivos = prazoDias ? prazoDias * (emDobro ? 2 : 1) : null;
  const fundamentos = manual ? [] : fundamentosDoPrazo({ contagem, emDobro, dobroMotivo: motivo, steps, tribunal, dobroFundamento: ex.dobro_fundamento });
  const avisos = (ex.avisos ?? []).filter((a) => !/^Feriados municipais/.test(a));
  const avisoDobro = emDobro && motivo ? DOBRO[motivo].aviso : null;
  const calc = quando(ex.calculado_em);
  const h = (s: string) => `${idBase}-${s}`;

  if (manual) {
    return (
      <div className="space-y-3 text-small">
        <p className="rounded-lg bg-sunken p-3 text-body text-ink">{ex.resumo ?? "Data informada pelo escritório."}</p>
        <p className="text-caption text-ink-2">Não houve cálculo automático: a data fatal foi digitada. Confira a contagem no sistema do tribunal antes de confirmar.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 text-small">
      {ex.resumo && <p className="rounded-lg bg-sunken p-3 text-body text-ink">{ex.resumo}</p>}

      <section aria-labelledby={h("linha")}>
        <h3 id={h("linha")} className="eyebrow">Linha do tempo</h3>
        <ol className="mt-3 space-y-3 border-l-2 border-line pl-4">
          {marcos.map((m) => (
            <li key={m.label + m.date} className="relative">
              <span aria-hidden className={`absolute -left-[1.3rem] top-1.5 size-2.5 rounded-full ${m.forte ? "bg-danger" : "bg-brand"}`} />
              <p className="text-caption text-muted">{m.label}</p>
              <p className={`text-data ${m.forte ? "font-semibold text-ink" : "text-ink-2"}`}>{fmtBR(m.date)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby={h("considerado")}>
        <h3 id={h("considerado")} className="eyebrow">O que foi considerado</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
          {prazoDias ? (
            <li>{prazoDias} dias {contagem === "uteis" ? "úteis" : "corridos"}{emDobro && efetivos ? `, em dobro: ${efetivos} dias` : ""}.</li>
          ) : null}
          <li>Para quem corre: {motivo ? DOBRO[motivo].label : emDobro ? "em dobro, sem dizer para quem (escolha em “Ajustar o prazo”)" : "prazo simples"}.</li>
          <li>Feriados nacionais{tribunal ? ` e os cadastrados para o ${tribunal}` : ""}.</li>
          {contagem === "uteis" ? <li>Suspensão de 20/12 a 20/01 (recesso forense).</li> : <li>Dias corridos: sábados, domingos e feriados contam.</li>}
          {metaInterna && dataFim && metaInterna < dataFim && (
            <li>Meta interna em {dmy(metaInterna)}{typeof ex.meta_dias === "number" ? `, ${ex.meta_dias} ${ex.meta_dias === 1 ? "dia útil" : "dias úteis"} antes do fatal` : ""}.</li>
          )}
        </ul>
      </section>

      {(naoContaram.length > 0 || fimDeSemana > 0) && (
        <section aria-labelledby={h("nao")}>
          <h3 id={h("nao")} className="eyebrow">Não contaram</h3>
          {naoContaram.length > 0 ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-ink-2">
                {naoContaram.length} {naoContaram.length === 1 ? "dia" : "dias"} por feriado ou suspensão{fimDeSemana ? `, além de ${fimDeSemana} de fim de semana` : ""}
              </summary>
              <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto pl-1 text-caption text-ink-2">
                {naoContaram.map((s) => (
                  <li key={s.date + (s.detail ?? "")}><span className="text-data text-[0.75rem]">{dmy(s.date)}</span> — {s.detail ?? s.label}</li>
                ))}
              </ul>
            </details>
          ) : <p className="mt-2 text-ink-2">{fimDeSemana} {fimDeSemana === 1 ? "dia" : "dias"} de fim de semana.</p>}
        </section>
      )}

      <section aria-labelledby={h("conferir")}>
        <h3 id={h("conferir")} className="eyebrow">Para conferir</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
          <li>Feriado municipal ou ponto facultativo da comarca (não estão na conta e só podem adiar a data).</li>
          <li>Suspensão de expediente ou indisponibilidade do sistema do tribunal no período.</li>
          <li>Se houve intimação por outro meio (portal do tribunal, pessoal), a contagem pode começar em outra data.</li>
        </ul>
      </section>

      {(avisoDobro || avisos.length > 0) && (
        <div className="space-y-2">
          {avisoDobro && <p className="rounded-lg bg-warn-50 px-3 py-2 text-caption text-ink-2">{avisoDobro}</p>}
          {avisos.map((a) => <p key={a} className="rounded-lg bg-warn-50 px-3 py-2 text-caption text-ink-2">{a}</p>)}
        </div>
      )}

      <section aria-labelledby={h("fund")}>
        <h3 id={h("fund")} className="eyebrow">Fundamentos legais</h3>
        <ul className="mt-2 space-y-1 text-caption text-ink-2">
          {fundamentos.map((f) => <li key={f}>{f}</li>)}
        </ul>
      </section>

      <p className="text-caption text-muted">
        Regras: {ex.versao ?? "nacionais, calculadas na captura (sem registro de versão)"}{calc ? ` · calculado em ${calc}` : ""}.
      </p>
    </div>
  );
}
