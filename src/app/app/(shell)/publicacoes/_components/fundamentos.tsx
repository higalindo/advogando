import type { ExplicacaoPrazo } from "@/components/prazo-explicacao";
import { baseLegalDoPasso } from "../_lib/paridade";
import { DOBRO, type DobroMotivo } from "../_lib/dobro";

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/**
 * "Fundamentos legais" passo a passo: como lemos a publicação (data de publicação e dobro) e cada passo
 * da contagem com a base legal ao lado. Complementa o "Como contamos" (que traz a linha do tempo e o que não contou).
 */
export function FundamentosLegais({ ex, contagem, prazoDias, emDobro, motivo, disponibilizacao, idBase }: {
  ex: ExplicacaoPrazo;
  contagem: "uteis" | "corridos";
  prazoDias: number | null;
  emDobro: boolean;
  motivo: DobroMotivo | null;
  disponibilizacao: string | null;
  idBase: string;
}) {
  const steps = ex.steps ?? [];
  if (!steps.length) return null;
  const achar = (f: (s: (typeof steps)[number]) => boolean) => steps.find(f) ?? null;
  const disp = achar((s) => s.kind === "marco" && /^disponibiliza/i.test(s.label));
  const pub = achar((s) => s.kind === "marco" && /^considera-se publicada/i.test(s.label));
  const dia1 = achar((s) => s.kind === "contado" && s.label === "Dia 1");
  const fim = achar((s) => s.kind === "vencimento");
  const pulados = steps.filter((s) => s.kind === "pulado");
  const fundDobro = (motivo ? DOBRO[motivo].fundamento : ex.dobro_fundamento ?? null)?.replace(/\.\s*$/, "") ?? null;

  type Passo = { titulo: string; quando?: string | null; texto: string; base: string | null };
  const passos: Passo[] = [];
  if (disp || disponibilizacao) passos.push({ titulo: "Disponibilização no DJEN", quando: disp?.date ?? disponibilizacao, texto: "Data em que a comunicação apareceu no Diário de Justiça Eletrônico Nacional.", base: baseLegalDoPasso({ label: "Disponibilização", kind: "marco" }, contagem) });
  if (pub) passos.push({ titulo: "Publicação", quando: pub.date, texto: "Primeiro dia útil depois da disponibilização.", base: baseLegalDoPasso(pub, contagem) });
  if (dia1) passos.push({ titulo: "Início da contagem (dia 1)", quando: dia1.date, texto: "Primeiro dia útil depois da publicação; o dia da publicação não conta.", base: baseLegalDoPasso(dia1, contagem) });
  passos.push({
    titulo: "Prazo em dobro",
    texto: emDobro ? `Contado em dobro${motivo ? `: ${DOBRO[motivo].label}` : ""}. Confira se a regra vale para este caso.` : "Sem dobro. Se o prazo correr para Fazenda Pública, MP, Defensoria ou litisconsortes com advogados diferentes, ajuste em “Para quem corre”.",
    base: emDobro ? fundDobro ?? "CPC arts. 180, 183, 186 ou 229" : "CPC arts. 180, 183, 186 e 229 (não aplicados)",
  });
  if (prazoDias) {
    passos.push({
      titulo: `Contagem de ${prazoDias * (emDobro ? 2 : 1)} dias ${contagem === "uteis" ? "úteis" : "corridos"}`,
      texto: contagem === "uteis" ? "Só contam os dias úteis." : "Contam todos os dias, inclusive sábados, domingos e feriados.",
      base: contagem === "uteis" ? "CPC art. 219" : "CPP art. 798",
    });
  }
  if (pulados.length) {
    const bases = [...new Set(pulados.map((s) => baseLegalDoPasso(s, contagem)).filter(Boolean))] as string[];
    passos.push({ titulo: "Dias não computados", texto: `${pulados.length} ${pulados.length === 1 ? "dia ficou" : "dias ficaram"} fora da conta (fins de semana, feriados, recesso ou dia sem expediente).`, base: bases.join("; ") || "CPC art. 216" });
  }
  if (fim) passos.push({ titulo: "Prazo fatal", quando: fim.date, texto: "Último dia para cumprir; vale até o fim do expediente eletrônico (23h59).", base: baseLegalDoPasso(fim, contagem) });

  const h = (s: string) => `${idBase}-${s}`;
  return (
    <details className="rounded-lg border border-line p-3 text-small">
      <summary className="cursor-pointer text-ui text-ink">Fundamentos legais</summary>
      <section aria-labelledby={h("lemos")} className="mt-3">
        <h3 id={h("lemos")} className="eyebrow">Como lemos a publicação</h3>
        <dl className="mt-2 space-y-2 text-ink-2">
          <div>
            <dt className="font-semibold text-ink">Publicação</dt>
            <dd>{disp || disponibilizacao ? `Disponibilizada em ${dmy(disp?.date ?? disponibilizacao!)}` : "Disponibilizada no DJEN"}{pub ? `, considerada publicada em ${dmy(pub.date)}` : ""}. <span className="text-muted">Lei 11.419/06, art. 4º, §§3º e 4º.</span></dd>
          </div>
          <div>
            <dt className="font-semibold text-ink">Dobro</dt>
            <dd>{emDobro ? `Em dobro${motivo ? ` (${DOBRO[motivo].label})` : ""}.` : "Sem dobro."}{fundDobro ? <span className="text-muted"> {fundDobro}.</span> : null}</dd>
          </div>
        </dl>
      </section>
      <section aria-labelledby={h("passos")} className="mt-4">
        <h3 id={h("passos")} className="eyebrow">Passos da contagem</h3>
        <ol className="mt-2 space-y-2.5">
          {passos.map((p, i) => (
            <li key={p.titulo} className="grid grid-cols-[1.5rem_1fr] gap-x-2">
              <span aria-hidden className="font-mono text-caption tabular-nums text-muted">{i + 1}.</span>
              <div>
                <p className="text-ui text-ink">{p.titulo}{p.quando ? <span className="ml-1 font-mono text-caption tabular-nums text-ink-2">{dmy(p.quando)}</span> : null}</p>
                <p className="text-ink-2">{p.texto}</p>
                {p.base && <p className="text-caption text-muted">Base legal: {p.base}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>
      {ex.versao && <p className="mt-4 text-caption text-muted">Versão da conta: <span className="font-mono">{ex.versao}</span></p>}
    </details>
  );
}
