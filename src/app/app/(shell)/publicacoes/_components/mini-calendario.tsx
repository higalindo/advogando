import type { PrazoStep } from "@/lib/prazos";
import { fromISO, toISO, isRecesso } from "@/lib/prazos";

/**
 * Mini-calendário do prazo: mês (ou meses) da contagem com a disponibilização, a publicação, o início,
 * os dias que não contaram (fim de semana, feriado, suspensão), a meta interna e a data fatal.
 * Usa os passos gravados pelo motor ("Como contamos"); sem eles (prazo lançado à mão), marca só a meta e o fatal
 * e deduz fim de semana e feriados pelo calendário do tribunal.
 */

type Tipo = "disp" | "pub" | "inicio" | "conta" | "pula" | "meta" | "fim";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SEMANA = [["D", "domingo"], ["S", "segunda"], ["T", "terça"], ["Q", "quarta"], ["Q", "quinta"], ["S", "sexta"], ["S", "sábado"]] as const;

const ROTULO: Record<Tipo, string> = {
  disp: "Disponibilizada no DJEN",
  pub: "Considerada publicada",
  inicio: "Início da contagem",
  conta: "Dia que conta",
  pula: "Não conta",
  meta: "Meta interna",
  fim: "Data fatal",
};

const COR: Record<Tipo, string> = {
  disp: "border border-dashed border-ink-2/50 text-ink",
  pub: "border border-ink-2/60 text-ink",
  inicio: "bg-brand-50 text-brand-700 ring-2 ring-brand",
  conta: "bg-brand-50 text-brand-700",
  pula: "bg-sunken text-muted line-through decoration-1",
  meta: "bg-warn-50 text-ink ring-2 ring-warn",
  fim: "bg-danger font-semibold text-on-danger",
};

const addDias = (iso: string, n: number) => toISO(new Date(fromISO(iso).getTime() + n * 86_400_000));
const mesDe = (iso: string) => iso.slice(0, 7);
const proximoMes = (ym: string) => { const [y, m] = ym.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };

export function MiniCalendario({ steps, disponibilizacao, publicacao, inicio, fim, meta, feriados, hoje, contagem, idBase }: {
  steps: PrazoStep[];
  disponibilizacao: string | null;
  publicacao: string | null;
  inicio: string | null;
  fim: string;
  meta: string | null;
  feriados: Set<string>;
  hoje: string;
  contagem: "uteis" | "corridos";
  idBase: string;
}) {
  const fimISO = fim.slice(0, 10);
  const metaISO = meta?.slice(0, 10) ?? null;
  const ini = inicio?.slice(0, 10) ?? null;
  const tipos = new Map<string, Tipo>();
  const motivos = new Map<string, string>();

  if (steps.length) {
    for (const s of steps) {
      if (s.kind === "pulado") { tipos.set(s.date, "pula"); if (s.detail) motivos.set(s.date, s.detail); }
      else if (s.kind === "contado") tipos.set(s.date, "conta");
    }
    // Corridos: o motor só grava o 1º e o último dia; os do meio contam (salvo suspensão já marcada)
    if (contagem === "corridos" && ini) {
      for (let d = ini, n = 0; d <= fimISO && n < 400; d = addDias(d, 1), n++) if (!tipos.has(d)) tipos.set(d, "conta");
    }
  } else if (ini || publicacao) {
    // Sem passos: deduz pelo calendário (fim de semana, feriado do tribunal, suspensão de 20/12 a 20/01)
    const de = ini ?? addDias(publicacao!, 1);
    for (let d = de, n = 0; d <= fimISO && n < 400; d = addDias(d, 1), n++) {
      const dow = fromISO(d).getUTCDay();
      const pula = contagem === "uteis" && (dow === 0 || dow === 6 || feriados.has(d) || isRecesso(fromISO(d)));
      tipos.set(d, pula ? "pula" : "conta");
      if (pula) motivos.set(d, dow === 0 ? "domingo" : dow === 6 ? "sábado" : feriados.has(d) ? "feriado" : "suspensão de prazos");
    }
  }
  if (disponibilizacao) tipos.set(disponibilizacao.slice(0, 10), "disp");
  if (publicacao) tipos.set(publicacao.slice(0, 10), "pub");
  if (ini) tipos.set(ini, "inicio");
  if (metaISO && metaISO !== fimISO) tipos.set(metaISO, "meta");
  tipos.set(fimISO, "fim");

  // Meses: do início (ou da publicação) até o fatal; no máximo 3 (o 1º e os 2 últimos)
  const primeiro = mesDe(ini ?? publicacao?.slice(0, 10) ?? fimISO);
  let meses: string[] = [];
  for (let m = primeiro; m <= mesDe(fimISO) && meses.length < 24; m = proximoMes(m)) meses.push(m);
  if (meses.length > 3) meses = [meses[0], ...meses.slice(-2)];

  const legenda: Tipo[] = ["inicio", "conta", "pula", "meta", "fim"];
  const usados = new Set(tipos.values());

  return (
    <div className="space-y-3">
      <div className="grid gap-3">
        {meses.map((ym) => {
          const [y, m] = ym.split("-").map(Number);
          const primeiroDia = `${ym}-01`;
          const offset = fromISO(primeiroDia).getUTCDay();
          const diasNoMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
          const cels: (string | null)[] = [...Array(offset).fill(null), ...Array.from({ length: diasNoMes }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`)];
          while (cels.length % 7) cels.push(null);
          const semanas: (string | null)[][] = [];
          for (let i = 0; i < cels.length; i += 7) semanas.push(cels.slice(i, i + 7));
          const capId = `${idBase}-${ym}`;
          return (
            <table key={ym} className="w-full table-fixed border-separate border-spacing-0.5 text-center font-mono text-xs tabular-nums" aria-labelledby={capId}>
              <caption id={capId} className="pb-1.5 text-left font-sans text-caption font-semibold capitalize text-ink">{MESES[m - 1]} de {y}</caption>
              <thead>
                <tr>{SEMANA.map(([l, nome], i) => <th key={i} scope="col" className="font-normal text-muted"><abbr title={nome} className="no-underline">{l}</abbr></th>)}</tr>
              </thead>
              <tbody>
                {semanas.map((sem, i) => (
                  <tr key={i}>
                    {sem.map((d, j) => {
                      if (!d) return <td key={j} />;
                      const t = tipos.get(d);
                      const motivo = motivos.get(d);
                      const rot = t ? `${ROTULO[t]}${t === "pula" && motivo ? ` (${motivo})` : ""}` : null;
                      const ehHoje = d === hoje;
                      return (
                        <td key={j} title={rot ? `${d.split("-").reverse().join("/")}: ${rot}` : undefined}
                          className={`mono rounded-md py-1 ${t ? COR[t] : "text-ink-2"} ${ehHoje ? "underline decoration-2 underline-offset-2" : ""}`}>
                          {Number(d.slice(8))}
                          {(rot || ehHoje) && <span className="sr-only"> de {MESES[m - 1]}: {[rot, ehHoje ? "hoje" : null].filter(Boolean).join(", ")}</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })}
      </div>
      <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-caption text-ink-2" aria-label="Legenda do calendário">
        {legenda.filter((t) => usados.has(t)).map((t) => (
          <li key={t} className="inline-flex items-center gap-1"><span aria-hidden className={`inline-block size-3 rounded ${COR[t]}`} />{ROTULO[t]}</li>
        ))}
        <li className="inline-flex items-center gap-1"><span aria-hidden className="mono underline decoration-2">7</span>Hoje</li>
      </ul>
    </div>
  );
}
